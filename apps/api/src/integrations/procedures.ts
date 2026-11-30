import type { AnyProcedure } from '@orpc/server';

/** W3's oRPC procedures (Stripe Terminal, push subscriptions, webhook tests…), merged like W2's. */
export const INTEGRATION_PROCEDURES: Record<string, Record<string, AnyProcedure>> = {};
