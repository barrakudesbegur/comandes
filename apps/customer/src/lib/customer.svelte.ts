import { z } from 'zod';

import { OrderCreateInput as OrderCreateInputSchema } from '@comandes/contract';
import { type CustomerToken, isToken, startsOnHold } from '@comandes/domain';

import {
  api,
  ApiProblem,
  type HandoverPayment,
  isRetryable,
  NetworkError,
  type Order,
  type OrderCreated,
  type OrderCreateInput,
  streamCustomerOrders,
  type StreamState,
} from './api/index.ts';
import type { StreamHandle } from './api/sse.ts';
import { backoffDelay } from './api/sse.ts';
import { errorMessage } from './errors.ts';
import { session } from './event.svelte.ts';
import { handoffDecision, handoffHash } from './handoff.ts';
import {
  applyCustomerEvent,
  NO_ORDERS,
  openUnpaidBalances,
  orderList,
  type OrdersState,
  upsertOrder,
} from './orders.ts';
import { isStandalone } from './push.ts';
import { customerToken, readJson, writeJson } from './storage.ts';
import { toast } from './toasts.svelte.ts';
import { streamReconnected } from './updater.ts';

/**
 * This phone's customer at the open event: its token, its orders (live from the customer stream), and what it does
 * to them. Changes are optimistic: the screen moves first and rolls back with a toast if the API says no.
 *
 * Orders paid at handover that can't be sent (no connection) wait in an outbox on the phone, with their idempotency
 * key, and go out when the connection comes back, even after a reload (ADR 0007). Orders paid now can't wait: paying
 * needs the network anyway.
 */

const OutboxEntry = z.object({ key: z.string(), body: OrderCreateInputSchema, createdAt: z.string() });
interface OutboxEntry {
  readonly key: string;
  readonly body: OrderCreateInput;
  readonly createdAt: string;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

class Customer {
  token: CustomerToken | undefined = $state();
  orders: OrdersState = $state(NO_ORDERS);
  connection: StreamState = $state('closed');
  /** Orders waiting in the outbox for a connection. */
  outbox: readonly OutboxEntry[] = $state([]);
  /** Optimistic versions shown until the API answers. */
  #optimistic: Readonly<Record<string, Order>> = $state({});

  readonly list: readonly Order[] = $derived(
    orderList({ ...this.orders, byId: { ...this.orders.byId, ...this.#optimistic } }),
  );

  #eventId: string | undefined;
  #slug: string | undefined;
  #stream: StreamHandle | undefined;
  #flushing = false;
  /** «Com pagaràs?» answers go out one after another, so the last tap is the one that stays. */
  #saying: Promise<unknown> = Promise.resolve();
  #said = 0;

  constructor() {
    window.addEventListener('online', () => void this.#flushOutbox());
  }

  open(eventId: string, slug: string): void {
    if (eventId === this.#eventId) return;
    this.#stream?.close();
    this.#eventId = eventId;
    this.#slug = slug;
    this.orders = NO_ORDERS;
    this.#optimistic = {};
    this.#adoptHandoff(slug);
    this.token = customerToken.get(slug);
    this.outbox = this.#readOutbox();
    this.#connect();
    void this.#flushOutbox();
  }

  order(orderId: string): Order | undefined {
    return this.#optimistic[orderId] ?? this.orders.byId[orderId];
  }

  /** Takes an order the API returned (a REST answer can arrive before the stream's copy). */
  receive(order: Order): void {
    this.orders = upsertOrder(this.orders, order);
  }

  /**
   * Places an order with its idempotency key, retrying brief failures with the same key so it's never placed
   * twice. With `queueIfOffline`, an order that can't get through waits in the outbox instead of failing.
   */
  async place(
    body: OrderCreateInput,
    key: string,
    options: { readonly queueIfOffline?: boolean } = {},
  ): Promise<OrderCreated | 'queued'> {
    const eventId = this.#eventId;
    if (eventId === undefined) throw new Error('No event is open');
    for (let attempt = 0; ; attempt += 1) {
      try {
        const created = await api.createOrder(eventId, body, key, this.token);
        this.#adopt(created);
        return created;
      } catch (error) {
        if (options.queueIfOffline === true && error instanceof NetworkError) {
          this.#queue({ key, body, createdAt: new Date().toISOString() });
          return 'queued';
        }
        if (!isRetryable(error) || attempt >= 2) throw error;
        await sleep(backoffDelay(attempt));
      }
    }
  }

  /** Cancels an order: it shows cancelled at once, and comes back if the API refuses. */
  async cancel(order: Order): Promise<void> {
    const eventId = this.#eventId;
    const token = this.token;
    if (eventId === undefined || token === undefined) return;
    await this.#optimistically(
      { ...order, status: 'cancelled', cancellation: { kind: 'cancelled', by: 'customer' } },
      () => api.cancelOrder(eventId, order.id, order.version, token),
    );
  }

  /**
   * Pays an order waiting for its payment when they get it instead: it shows placed at once (its number comes with the
   * answer), and goes back to waiting if the API refuses. Asking again is harmless, so a brief drop tries again.
   */
  async payAtHandover(order: Order, handoverPayment?: HandoverPayment): Promise<Order | undefined> {
    const eventId = this.#eventId;
    const { token } = this;
    if (eventId === undefined || token === undefined) return undefined;
    const placedAt = new Date().toISOString();
    const policy = session.event?.payFirst;
    const holds =
      policy !== undefined &&
      startsOnHold(policy, {
        totalCents: order.money.balanceCents,
        openUnpaidBalances: openUnpaidBalances(this.list),
      });
    return this.#optimistically(
      {
        ...order,
        status: 'placed',
        paymentChoice: 'atHandover',
        placedAt,
        // A try still open is given up; if its money arrives all the same, the order ends paid.
        payments: order.payments.map((payment) =>
          payment.status === 'pending' ? { ...payment, status: 'cancelled' as const } : payment,
        ),
        ...(holds ? { hold: { at: placedAt } } : {}),
        ...(handoverPayment === undefined ? {} : { handoverPayment }),
      },
      async () => {
        for (let attempt = 0; ; attempt += 1) {
          try {
            return await api.payAtHandover(eventId, order.id, token, handoverPayment);
          } catch (error) {
            if (!isRetryable(error) || attempt >= 2) throw error;
            await sleep(backoffDelay(attempt));
          }
        }
      },
    );
  }

  /** «Com pagaràs?»: shown at once, and taken back if the API says no. */
  async sayHowToPay(order: Order, handoverPayment: HandoverPayment): Promise<void> {
    const eventId = this.#eventId;
    const { token } = this;
    if (eventId === undefined || token === undefined) return;
    const turn = (this.#said += 1);
    this.#show({ ...order, handoverPayment });
    const answer = this.#saying.then(() => api.setHandoverPayment(eventId, order.id, handoverPayment, token));
    this.#saying = answer.catch(() => undefined);
    try {
      this.receive(await answer);
    } finally {
      // A later tap is still on its way: its answer stays on screen.
      if (turn === this.#said) this.#settle(order.id);
    }
  }

  #show(order: Order): void {
    this.#optimistic = { ...this.#optimistic, [order.id]: order };
  }

  #settle(orderId: string): void {
    const { [orderId]: _dropped, ...rest } = this.#optimistic;
    this.#optimistic = rest;
  }

  /** Shows `order` until `send` answers: with the API's order then, or as it was if it fails. */
  async #optimistically(order: Order, send: () => Promise<Order>): Promise<Order> {
    this.#show(order);
    try {
      const updated = await send();
      this.receive(updated);
      return updated;
    } finally {
      this.#settle(order.id);
    }
  }

  /** The Home Screen app's first open: it may take the token from the fragment (handoff.ts says when). */
  #adoptHandoff(slug: string): void {
    const decision = handoffDecision(location.hash, {
      standalone: isStandalone(),
      hasToken: customerToken.get(slug) !== undefined,
    });
    if (decision.clear) history.replaceState(history.state, '', location.pathname + location.search);
    if (decision.adopt !== undefined) customerToken.set(slug, decision.adopt);
  }

  /** The fragment that carries the token into a Home Screen app (handoff.ts). */
  handoffHash(): string | undefined {
    return this.token === undefined ? undefined : handoffHash(this.token);
  }

  #adopt(created: OrderCreated): void {
    const issued = created.customer;
    if (issued !== undefined && this.#slug !== undefined && isToken('customer', issued.token)) {
      customerToken.set(this.#slug, issued.token);
      this.token = issued.token;
      this.#connect();
    }
    this.receive(created.order);
  }

  #connect(): void {
    this.#stream?.close();
    const { token } = this;
    const eventId = this.#eventId;
    if (token === undefined || eventId === undefined) {
      this.connection = 'closed';
      return;
    }
    this.#stream = streamCustomerOrders(eventId, token, {
      onEvent: (event) => {
        this.orders = applyCustomerEvent(this.orders, event);
      },
      onState: (state) => {
        // Back after a drop: a deploy drops every stream at once, so a newer build is likeliest now.
        if (state === 'open' && this.connection === 'retrying') streamReconnected();
        this.connection = state;
      },
      onFatal: (status) => {
        // The API doesn't know this token (a new server, or a token from elsewhere): the next order makes a new one.
        if (status === 401) this.token = undefined;
      },
    });
  }

  #readOutbox(): OutboxEntry[] {
    const parsed = z.array(OutboxEntry).safeParse(readJson(`outbox:${this.#slug ?? ''}`));
    return parsed.success ? parsed.data : [];
  }

  #queue(entry: OutboxEntry): void {
    this.outbox = [...this.outbox.filter((item) => item.key !== entry.key), entry];
    writeJson(`outbox:${this.#slug ?? ''}`, this.outbox);
  }

  #dequeue(key: string): void {
    this.outbox = this.outbox.filter((item) => item.key !== key);
    writeJson(`outbox:${this.#slug ?? ''}`, this.outbox.length === 0 ? undefined : this.outbox);
  }

  async #flushOutbox(): Promise<void> {
    const eventId = this.#eventId;
    if (this.#flushing || eventId === undefined || this.outbox.length === 0) return;
    this.#flushing = true;
    try {
      for (const entry of this.outbox) {
        try {
          const created = await api.createOrder(eventId, entry.body, entry.key, this.token);
          this.#adopt(created);
          this.#dequeue(entry.key);
          toast(
            created.order.number === undefined ? 'Comanda enviada' : `Comanda ${String(created.order.number)} enviada`,
            'success',
          );
        } catch (error) {
          // Refused for good (sold out, paused…): it can't go through, so it leaves the outbox.
          if (error instanceof ApiProblem && !isRetryable(error)) {
            this.#dequeue(entry.key);
            toast(
              errorMessage(error, (id) => session.name(id)),
              'error',
            );
          } else break;
        }
      }
    } finally {
      this.#flushing = false;
    }
  }
}

export const customer = new Customer();
