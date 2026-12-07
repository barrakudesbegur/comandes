import type { MemberId } from '@comandes/domain';

/**
 * Who does a change made on this device (domain.md › Who may do what, screens.md › Bar view):
 * - a personal device: its session's member, so nothing is asked and no member is named;
 * - a shared device: the acting member, picked with one tap. Nobody picked («Ningú») is a normal state: the bar view
 *   stays in full view, and a change first asks «Qui ets?», then goes on with the tap that asked, in that member's
 *   name. Closing the picker drops the change, with nothing sent.
 *
 * Pure (no React Native), so it's unit tested (test/bar-acting-gate.test.ts). ActingMember.tsx wires it to the name
 * picker and the stored pick.
 */

/** What a change carries: its acting member on a shared device, nothing on a personal one. */
export interface Actor {
  readonly actingMember?: MemberId;
}

/** Whoever the device shows as acting: enough to name them in a change. */
export interface Picked {
  readonly memberId: MemberId;
}

/** Who a change is done by, once known. */
export interface ActorTurn<T extends Picked> {
  /** The acting member, on a shared device. */
  readonly acting?: T;
  /** What the change sends: `{ actingMember }` on a shared device, `{}` on a personal one. */
  readonly actor: Actor;
}

function turnOf<T extends Picked>(acting: T | undefined): ActorTurn<T> {
  return acting === undefined ? { actor: {} } : { acting, actor: { actingMember: acting.memberId } };
}

/**
 * Which device this is: `true` shared, `false` personal, `undefined` not known yet (`GET /me` still loading, say on a
 * cold start). Not known counts as shared: a change made then names its pick, or asks «Qui ets?». Taking it for a
 * personal device would send a shared device's change with no member, which the API refuses.
 */
export type SharedOrUnknown = boolean | undefined;

/** Which device `GET /me` says this is, if it has answered yet. */
export function sharedOf(kind: 'shared' | 'personal' | undefined): SharedOrUnknown {
  return kind === undefined ? undefined : kind === 'shared';
}

/**
 * Who does a change right now, without asking: `'ask'` on a shared device (or one not known yet) with nobody picked.
 * A personal device never names anyone, even if a pick is left over from when it was shared.
 */
export function actorNow<T extends Picked>(shared: SharedOrUnknown, current: T | undefined): ActorTurn<T> | 'ask' {
  if (shared === false) return { actor: {} };
  return current === undefined ? 'ask' : turnOf(current);
}

/** Who does a change, asking «Qui ets?» first when nobody is picked. `undefined`: the picker was closed. */
export async function ensureActor<T extends Picked>(options: {
  readonly shared: SharedOrUnknown;
  readonly current: T | undefined;
  readonly ask: () => Promise<T | undefined>;
}): Promise<ActorTurn<T> | undefined> {
  const now = actorNow(options.shared, options.current);
  if (now !== 'ask') return now;
  const picked = await options.ask();
  return picked === undefined ? undefined : turnOf(picked);
}

/**
 * Runs a change with who does it: at once when that's known (no flicker, no lost tap), or after «Qui ets?». A closed
 * picker never runs it.
 */
export function withActorTurn<T extends Picked>(
  options: {
    readonly shared: SharedOrUnknown;
    readonly current: T | undefined;
    readonly ask: () => Promise<T | undefined>;
  },
  run: (turn: ActorTurn<T>) => void,
): void {
  const now = actorNow(options.shared, options.current);
  if (now !== 'ask') {
    run(now);
    return;
  }
  void options.ask().then((picked) => {
    if (picked !== undefined) run(turnOf(picked));
  });
}

// One question at a time --------------------------------------------------------------------------------------------

export interface Question<Q, A> {
  /** Opens the question and waits for its answer; `undefined` if it's dismissed. A new one dismisses the one before. */
  readonly ask: (question: Q) => Promise<A | undefined>;
  /** Answers the open question (`undefined`: dismissed) and closes it. */
  readonly settle: (answer: A | undefined) => void;
  /** The open question, for the host that shows it; `null` when none. A new object for each question. */
  readonly current: () => { readonly question: Q; readonly id: number } | null;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A question asked from anywhere and answered by a dialog mounted once (the name picker's host, as the approval's):
 * `await question.ask(…)` from a tap, `question.settle(…)` from the dialog.
 */
export function createQuestion<Q, A>(): Question<Q, A> {
  let open: { readonly question: Q; readonly id: number; readonly resolve: (answer: A | undefined) => void } | null =
    null;
  let shown: { readonly question: Q; readonly id: number } | null = null;
  let next = 0;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of listeners) listener();
  };
  const settle = (answer: A | undefined): void => {
    const current = open;
    open = null;
    shown = null;
    emit();
    current?.resolve(answer);
  };
  return {
    ask: (question) => {
      if (open !== null) settle(undefined);
      next += 1;
      const id = next;
      return new Promise((resolve) => {
        open = { question, id, resolve };
        shown = { question, id };
        emit();
      });
    },
    settle,
    current: () => shown,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
