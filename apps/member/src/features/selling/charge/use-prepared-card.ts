import { useEffect, useEffectEvent, useRef, useState } from 'react';

import type { Cents, EventId, MemberId } from '@comandes/domain';

import { logApiError, logFailure, toApiError } from '@/api';

import { cancelCardIntent, prepareCardIntent } from '../mutations.ts';
import type { TapToPay } from '../tap-to-pay/context.ts';
import { PREPARE_RETRY_MS, PREPARED_MARGIN_MS, preparedFits, type PreparedCard } from './prepared-card.ts';

export interface PreparedCards {
  /** The held intent for this press, if one fits: it's the caller's from then on (attach it, or cancel it). */
  readonly take: (press: {
    readonly amountCents: Cents;
    readonly actingMember: MemberId | undefined;
  }) => PreparedCard | undefined;
}

/**
 * Keeps a card intent prepared and held while `wanted` (prepared-card.ts › wantsPreparedCard): made by the API,
 * retrieved by the SDK, then made again when the amount or the acting member changes, or before the API would cancel
 * it. One nobody will press is cancelled (the sheet closes, another method, the amount changes); the API cancels any
 * it never hears about after 15 minutes. Any failure just leaves the press on the usual path (create, then Apple's
 * screen), and it's tried again in a while.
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
  /** Bumped to run the effect again: before the held one expires, or a while after a failure. */
  const [tick, setTick] = useState(0);

  const drop = useEffectEvent((card: PreparedCard): void => {
    tap.release(card.clientSecret);
    void cancelCardIntent({
      eventId,
      paymentIntentId: card.paymentIntentId,
      ...(card.actingMember === undefined ? {} : { actingMember: card.actingMember }),
    }).catch((error: unknown) => {
      logApiError('Tap to Pay: cancel a prepared intent', toApiError(error));
    });
  });

  const make = useEffectEvent(async (isLive: () => boolean): Promise<void> => {
    const acting = actingMember === undefined ? {} : { actingMember };
    const made = await prepareCardIntent({ eventId, amountCents, ...acting });
    const card: PreparedCard = {
      paymentIntentId: made.paymentIntentId,
      clientSecret: made.clientSecret,
      amountCents,
      actingMember,
      expiresAtMs: Date.parse(made.expiresAt),
    };
    if (!isLive()) {
      drop(card);
      return;
    }
    try {
      await tap.hold(card.clientSecret);
    } catch (error) {
      drop(card);
      throw error;
    }
    if (!isLive()) {
      drop(card);
      return;
    }
    heldRef.current = card;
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
    make(() => live).catch((error: unknown) => {
      logFailure('Tap to Pay: prepare a card intent', error instanceof Error ? error.message : String(error));
      if (live) {
        retry = setTimeout(() => {
          setTick((n) => n + 1);
        }, PREPARE_RETRY_MS);
      }
    });
    return () => {
      live = false;
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [wanted, amountCents, actingMember, eventId, tick]);

  // The sheet goes away: nobody will press it.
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
  };
}
