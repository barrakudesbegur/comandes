import type { AnyProcedure } from '@orpc/server';

import { authorizeMember, nowIso, roomCaller, runInRoom } from '../api/context.ts';
import { os } from '../api/orpc.ts';
import { getWebhookEndpoint } from '../db/api-clients.ts';
import { getEvent } from '../db/events.ts';
import { ApiProblem } from '../http/problem.ts';
import { queryRoom } from '../room/stub.ts';
import { ReportRows, reportCsv } from './reports/rows.ts';
import { createConnectionToken, ensureLocation, terminalInfo } from './stripe/terminal.ts';
import { listDeliveries } from './webhooks/deliveries.ts';
import { sendTestWebhook } from './webhooks/test.ts';

/**
 * W3's oRPC procedures, merged into the router group by group (src/api/router.ts): Stripe Terminal, customers'
 * Web Push subscriptions, the sheet and the CSV, and the webhook endpoints' «Send test» and «recent deliveries».
 */

// Stripe Terminal -------------------------------------------------------------------------------------------------

async function eventFor(db: D1Database, eventId: Parameters<typeof getEvent>[1]) {
  const event = await getEvent(db, eventId);
  if (event === undefined) throw new ApiProblem('notFound');
  return event;
}

/** A connection token for the event's Location. Any member who can work at the event, open or being set up. */
const createConnectionTokenProcedure = os.payments.createConnectionToken.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.body;
  await authorizeMember(ctx, 'roster.read', { eventId });
  if (ctx.config.stripe === undefined) throw new ApiProblem('featureDisabled', { feature: 'tapToPay' });
  const event = await eventFor(ctx.env.DB, eventId);
  const locationId = await ensureLocation(ctx.env.DB, ctx.config, event);
  if (locationId === undefined) {
    throw new ApiProblem('featureDisabled', { feature: 'tapToPay' }, 'The event has no venue address for Tap to Pay.');
  }
  return { secret: await createConnectionToken(ctx.config, locationId) };
});

const getTerminalProcedure = os.payments.getTerminal.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  await authorizeMember(ctx, 'roster.read', { eventId });
  const event = await eventFor(ctx.env.DB, eventId);
  return terminalInfo(ctx.env.DB, ctx.config, event, input.query.platform);
});

// Web Push subscriptions -----------------------------------------------------------------------------------------

const createPushSubscriptionProcedure = os.customers.createPushSubscription.handler(async ({ context: ctx, input }) => {
  if (ctx.config.webPush === undefined || ctx.caller.client?.usesComandesPush !== true) {
    throw new ApiProblem('featureDisabled', { feature: 'webPush' });
  }
  const result = await runInRoom(ctx, input.params.eventId, 'push.subscribe', { subscription: input.body });
  return result.value;
});

const deletePushSubscriptionProcedure = os.customers.deletePushSubscription.handler(async ({ context: ctx, input }) => {
  await runInRoom(ctx, input.params.eventId, 'push.unsubscribe', { subscriptionId: input.params.subscriptionId });
});

// Reports ---------------------------------------------------------------------------------------------------------

const syncSheetProcedure = os.reports.syncSheet.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  if (ctx.config.google === undefined) throw new ApiProblem('featureDisabled', { feature: 'sheets' });
  const result = await runInRoom(ctx, eventId, 'sheets.sync', {}, { approvalAction: 'sheet.sync' });
  return result.value;
});

const getReportCsvProcedure = os.reports.getReportCsv.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const caller = await roomCaller(ctx, eventId, 'report.read');
  const rows = ReportRows.parse(await queryRoom(ctx.env, eventId, 'reports.lines', {}, caller));
  const event = await eventFor(ctx.env.DB, eventId);
  const day = nowIso(ctx).slice(0, 10);
  return new File([reportCsv(rows)], `comandes-${event.slug}-${day}.csv`, { type: 'text/csv' });
});

// Webhook endpoints -----------------------------------------------------------------------------------------------

async function requireEndpoint(db: D1Database, clientId: Parameters<typeof getWebhookEndpoint>[1], endpointId: string) {
  const endpoint = await getWebhookEndpoint(db, clientId, endpointId);
  if (endpoint === undefined) throw new ApiProblem('notFound');
  return endpoint;
}

const testWebhookEndpointProcedure = os.apiClients.testWebhookEndpoint.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'apiClient.manage');
  const endpoint = await requireEndpoint(ctx.env.DB, input.params.clientId, input.params.endpointId);
  await eventFor(ctx.env.DB, input.body.eventId);
  return sendTestWebhook(ctx.env, ctx.config.sessionPepper, endpoint, input.body.eventId, ctx.now.getTime());
});

const listWebhookDeliveriesProcedure = os.apiClients.listWebhookDeliveries.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'apiClient.manage');
  const endpoint = await requireEndpoint(ctx.env.DB, input.params.clientId, input.params.endpointId);
  return listDeliveries(ctx.env.DB, endpoint.id, {
    limit: input.query.limit,
    nowMs: ctx.now.getTime(),
    ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
  });
});

export const INTEGRATION_PROCEDURES: Record<string, Record<string, AnyProcedure>> = {
  payments: { createConnectionToken: createConnectionTokenProcedure, getTerminal: getTerminalProcedure },
  customers: {
    createPushSubscription: createPushSubscriptionProcedure,
    deletePushSubscription: deletePushSubscriptionProcedure,
  },
  reports: { syncSheet: syncSheetProcedure, getReportCsv: getReportCsvProcedure },
  apiClients: {
    testWebhookEndpoint: testWebhookEndpointProcedure,
    listWebhookDeliveries: listWebhookDeliveriesProcedure,
  },
};
