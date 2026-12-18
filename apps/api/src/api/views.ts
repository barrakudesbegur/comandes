import type { z } from 'zod';

import type { Device, Event, MemberProfile, Session, SessionDevice } from '@comandes/contract';
import { type MemberId, UNPAID_ORDER_CEILING } from '@comandes/domain';

import type { IssuedTokens, Transport } from '../auth/sessions.ts';
import type { DeviceRecord } from '../db/devices.ts';
import { DEFAULT_NOTICES, type EventRecord, tableLinkTemplateOf } from '../db/events.ts';
import type { MemberRecord } from '../db/members.ts';
import type { OrganizationRecord } from '../db/organization.ts';
import type { Config } from '../env.ts';
import { stripeBlock } from '../integrations/stripe/payments.ts';
import type { EventDoc } from '../room/state.ts';
import { onlinePaymentsView } from '../room/views.ts';

/** D1 records as the contract's resources. Optional fields are left out when empty, never null. */

type Opt<K extends string, V> = Partial<Record<K, V>>;
function opt<K extends string, V>(key: K, value: V | undefined): Opt<K, V> {
  return (value === undefined ? {} : { [key]: value }) as Opt<K, V>; // An object with `key` only when `value` exists.
}

export function memberProfile(member: MemberRecord): z.output<typeof MemberProfile> {
  return {
    id: member.id,
    email: member.email,
    name: member.name,
    shortName: member.shortName,
    kind: member.kind,
    admin: member.admin,
    status: member.status,
    hasPin: member.pinHash !== undefined,
    pinLocked: member.pinLocked,
    ...opt('avatarUrl', member.avatarUrl),
  };
}

export function sessionDevice(device: DeviceRecord): z.output<typeof SessionDevice> {
  return { id: device.id, kind: device.kind, ...opt('eventId', device.eventId), ...opt('stationId', device.stationId) };
}

export function deviceView(device: DeviceRecord): z.output<typeof Device> {
  return {
    id: device.id,
    kind: device.kind,
    platform: device.platform,
    ...opt('name', device.name),
    ...opt('memberId', device.memberId),
    ...opt('eventId', device.eventId),
    ...opt('stationId', device.stationId),
    createdAt: device.createdAt,
    ...opt('lastSeenAt', device.lastSeenAt),
    ...opt('expiresAt', device.expiresAt),
    ...opt('revokedAt', device.revokedAt),
  };
}

export function sessionView(
  tokens: Pick<IssuedTokens, 'accessToken' | 'refreshToken' | 'accessExpiresAt' | 'refreshExpiresAt'>,
  account: MemberRecord,
  device: DeviceRecord,
  transport: Transport,
): z.output<typeof Session> {
  const common = {
    accessExpiresAt: tokens.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
    member: memberProfile(account),
    device: sessionDevice(device),
  };
  return transport === 'bearer'
    ? { transport, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, ...common }
    : { transport, ...common };
}

export function organizationView(organization: OrganizationRecord) {
  return {
    name: organization.name,
    taxId: organization.taxId,
    address: organization.address,
    email: organization.email,
    ...opt('phone', organization.phone),
    ...opt('privacyUrl', organization.privacyUrl),
    ...opt('legalUrl', organization.legalUrl),
  };
}

/** The registry document an event's room keeps (everything but the status and customer ordering, which it owns). */
export function eventDoc(
  event: EventRecord,
  managerIds: readonly MemberId[],
  config: Pick<Config, 'publicOrigin'>,
): EventDoc & { readonly tableLinkTemplate: string } {
  return {
    id: event.id,
    slug: event.slug,
    name: event.name,
    ...opt('startsAt', event.startsAt),
    ...opt('endsAt', event.endsAt),
    timeZone: 'Europe/Madrid',
    currency: 'eur',
    defaultVatRate: event.defaultVatRate,
    payFirst: event.settings.payFirst,
    askCashAmount: event.settings.askCashAmount,
    notices: event.settings.notices ?? DEFAULT_NOTICES,
    ...opt('venueAddress', event.venueAddress),
    tableLinkTemplate: tableLinkTemplateOf(event.settings, config.publicOrigin),
    customerRateLimits: event.settings.customerRateLimits,
    managerIds: [...managerIds],
    ...opt('onlinePaymentProvider', event.settings.onlinePaymentProvider),
    ...opt('sheetUrl', event.sheetUrl),
    ...opt('copiedFromEventId', event.copiedFromEventId),
    ...opt('openedAt', event.openedAt),
    ...opt('closedAt', event.closedAt),
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}

/** An event as members see it, from D1 alone (for lists: the status is D1's mirror of the room's). */
export function eventFromRecord(
  event: EventRecord,
  managerIds: readonly MemberId[],
  organization: OrganizationRecord | undefined,
  config: Config,
): z.output<typeof Event> {
  const { onlinePaymentProvider, ...doc } = eventDoc(event, managerIds, config);
  return {
    ...doc,
    unpaidOrderLimits: { ...UNPAID_ORDER_CEILING },
    onlinePayments: onlinePaymentsView(onlinePaymentProvider, config),
    status: event.status,
    customerOrdering: event.settings.customerOrdering,
    ...(organization === undefined ? {} : { seller: organizationView(organization) }),
    ...stripeBlock(config),
    ...(config.webPush === undefined ? {} : { webPush: { vapidPublicKey: config.webPush.publicKey } }),
  };
}
