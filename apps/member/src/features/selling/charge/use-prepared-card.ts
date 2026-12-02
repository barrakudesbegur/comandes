import { useEffect, useEffectEvent, useRef, useState } from 'react';

import type { Cents, EventId, MemberId } from '@comandes/domain';

import { logApiError, logFailure, toApiError } from '@/api';

import { cancelCardIntent, prepareCardIntent } from '../mutations.ts';
import type { TapToPay } from '../tap-to-pay/context.ts';
import {
  claimPreparation,
  keepPreparation,
  PREPARE_RETRY_MS,
  PREPARED_MARGIN_MS,
  preparedFits,
  type PreparedCard,
  type Preparation,
} from './prepared-card.ts';

export interface PreparedCards {
  /**
   * The held intent for this press, if one fits: it's the caller's from then on (attach it, or `discard` it). Taken
   * at the press itself, before the attempt's first state change: that change stops wanting one, which would drop it.
   */
  readonly take: (press: {
    readonly amountCents: Cents;
    readonly actingMember: MemberId | undefined;
  }) => PreparedCard | undefined;
  /**
   * Nothing held yet but one on its way for this press: claimed at the press (with `take`, before the first state
   * change), so it isn't dropped. Resolves to the card once held (the caller's, as with `take`), or undefined if it
   * failed: then the usual path.
   */
  readonly claim: (press: {
    readonly amountCents: Cents;
    readonly actingMember: MemberId | undefined;
  }) => Promise<PreparedCard | undefined> | undefined;
  /** One taken but not used after all (the attempt was dropped before Apple's screen): released and cancelled. */
  readonly discard: (card: PreparedCard) => void;
}

/**
 * Keeps a card intent prepared and held while `wanted` (prepared-card.ts › wantsPreparedCard): made by the API,
 * retrieved by the SDK, then made again when the amount or the acting member changes, or before the API would cancel
 * it. One nobody will press is cancelled (the sheet closes, another method, the amount changes); the API cancels any
 * it never hears about after 15 minutes. One a press claimed while on its way is the press's. Any failure just leaves
 * the press on the usual path (create, then Apple's screen), and it's tried again in a while.
 */
export function usePreparedCard(options: {
  readonly eventId: EventId;
  readonly amountCents: Cents;
  readonly actingMember: MemberId | undefined;
  readonly wanted: boolean;
  readonly tap: TapToPay;
}): PreparedCards {
  const { eventId, amountCents, actingMember, wanted, tap } = options;
  const heldRef = useRef<PreparedCard | undefined>(undefined);
  /** The one on its way, if any: a press can claim it (prepared-card.ts › Preparation). */
  const onItsWayRef = useRef<Preparation | undefined>(undefined);
  /** Bumped to run the effect again: before the held one expires, or a while after a failure. */
  const [tick, setTick] = useState(0);

  const release = (card: PreparedCard): void => {
    tap.release(card.clientSecret);
    void cancelCardIntent({
      eventId,
      paymentIntentId: card.paymentIntentId,
      ...(card.actingMember === undefined ? {} : { actingMember: card.actingMember }),
    }).catch((error: unknown) => {
      logApiError('Tap to Pay: cancel a prepared intent', toApiError(error));
    });
  };
  const drop = useEffectEvent(release);

  /** Made and held, or undefined when it stopped being kept on the way (then dropped here). */
  const make = useEffectEvent(async (kept: () => boolean): Promise<PreparedCard | undefined> => {
    const acting = actingMember === undefined ? {} : { actingMember };
    const made = await prepareCardIntent({ eventId, amountCents, ...acting });
    const card: PreparedCard = {
      paymentIntentId: made.paymentIntentId,
      clientSecret: made.clientSecret,
      amountCents,
      actingMember,
      expiresAtMs: Date.parse(made.expiresAt),
    };
    if (!kept()) {
      drop(card);
      return undefined;
    }
    try {
      await tap.hold(card.clientSecret);
    } catch (error) {
      drop(card);
      throw error;
    }
    if (!kept()) {
      drop(card);
      return undefined;
    }
    return card;
  });

  useEffect(() => {
    const current = heldRef.current;
    if (wanted && current !== undefined && preparedFits(current, { amountCents, actingMember, nowMs: Date.now() })) {
      // Still good: prepared again a little before the API would cancel it.
      const timer = setTimeout(
        () => {
          setTick((n) => n + 1);
        },
        Math.max(0, current.expiresAtMs - PREPARED_MARGIN_MS - Date.now()),
      );
      return () => {
        clearTimeout(timer);
      };
    }
    if (current !== undefined) {
      heldRef.current = undefined;
      drop(current);
    }
    if (!wanted) return undefined;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // What a press that claims it waits for: the card once held, or undefined (then the usual path).
    let settle: (card: PreparedCard | undefined) => void = () => undefined;
    const preparation: Preparation = {
      amountCents,
      actingMember,
      claimed: false,
      card: new Promise<PreparedCard | undefined>((resolve) => {
        settle = resolve;
      }),
    };
    onItsWayRef.current = preparation;
    make(() => keepPreparation(live, preparation)).then(
      (card) => {
        if (onItsWayRef.current === preparation) onItsWayRef.current = undefined;
        settle(card);
        // Dropped on the way, or a press claimed it (the attempt has it now).
        if (card === undefined || preparation.claimed) return;
        if (live) heldRef.current = card;
        else drop(card);
      },
      (error: unknown) => {
        if (onItsWayRef.current === preparation) onItsWayRef.current = undefined;
        settle(undefined);
        logFailure('Tap to Pay: prepare a card intent', error instanceof Error ? error.message : String(error));
        if (live && !preparation.claimed) {
          retry = setTimeout(() => {
            setTick((n) => n + 1);
          }, PREPARE_RETRY_MS);
        }
      },
    );
    return () => {
      live = false;
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [wanted, amountCents, actingMember, eventId, tick]);

  // The sheet goes away: nobody will press it. One still on its way and unclaimed is dropped when it lands.
  useEffect(
    () => () => {
      const current = heldRef.current;
      heldRef.current = undefined;
      if (current !== undefined) drop(current);
    },
    [],
  );

  return {
    take: (press) => {
      const current = heldRef.current;
      if (current === undefined || !preparedFits(current, { ...press, nowMs: Date.now() })) return undefined;
      heldRef.current = undefined;
      return current;
    },
    claim: (press) => {
      const claimed = claimPreparation(onItsWayRef.current, press);
      if (claimed === undefined) return undefined;
      onItsWayRef.current = undefined;
      return claimed.card;
    },
    discard: release,
  };
}
