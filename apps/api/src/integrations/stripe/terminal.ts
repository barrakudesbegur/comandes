import { z } from 'zod';

import { EventId as EventIdSchema, type TerminalInfo } from '@comandes/contract';
import type { DevicePlatform, EventId } from '@comandes/domain';

import { type EventRecord, updateEvent } from '../../db/events.ts';
import { first } from '../../db/sql.ts';
import type { Config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { StripeClient, toStripeProblem } from './client.ts';
import { METADATA_KEYS, StripeConnectionToken, StripeLocation } from './schemas.ts';

/**
 * Stripe Terminal for Tap to Pay: one Location per event at its venue address, created the first time a member
 * needs it and kept on the event (D1 `events.stripe_location_id`); connection tokens scoped to that Location; and
 * whether Tap to Pay is on for a platform (`TAP_TO_PAY_PLATFORMS`, flipped per platform once Apple and Stripe
 * approve).
 */

export interface VenueAddress {
  readonly line1: string;
  readonly city: string;
  readonly postalCode: string;
  readonly state?: string;
}

/** A Spanish postal code: 01000 to 52999. */
const POSTAL_CODE = /\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/u;

/**
 * Reads the venue address members type (`Plaça de la Vila, 1, 17255 Begur, Girona`): the street before the postal
 * code, the town after it (in the same part or the next), and an optional province after the town. `undefined`
 * when there's no street, postal code or town.
 */
export function parseVenueAddress(text: string): VenueAddress | undefined {
  const parts = text
    .split(/[,\n]/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const index = parts.findIndex((part) => POSTAL_CODE.test(part));
  if (index <= 0) return undefined;
  const part = parts[index] ?? '';
  const match = POSTAL_CODE.exec(part);
  if (match === null) return undefined;
  const postalCode = match[0];
  const sameAfter = part.slice(match.index + postalCode.length).trim();
  const sameBefore = part.slice(0, match.index).trim();
  let city = sameAfter;
  let next = index + 1;
  if (city === '') {
    city = parts[next] ?? '';
    next += 1;
  }
  const lineParts = parts.slice(0, index);
  if (sameBefore !== '') lineParts.push(sameBefore);
  const line1 = lineParts.join(', ');
  const state = parts.slice(next).join(', ');
  if (line1 === '' || city === '') return undefined;
  return { line1, city, postalCode, ...(state === '' ? {} : { state }) };
}

function client(config: Config): StripeClient {
  if (config.stripe === undefined) throw new ApiProblem('featureDisabled', { feature: 'tapToPay' });
  return new StripeClient(config.stripe.secretKey);
}

/**
 * The event's Location, created on first use. The idempotency key names the event and the address, so two members
 * opening Tap to Pay at once get the same Location; a new address makes a new one.
 */
export async function ensureLocation(db: D1Database, config: Config, event: EventRecord): Promise<string | undefined> {
  if (event.stripeLocationId !== undefined) return event.stripeLocationId;
  const address = event.venueAddress === undefined ? undefined : parseVenueAddress(event.venueAddress);
  if (address === undefined) return undefined;
  const stripe = client(config);
  const key = await addressKey(event.id, address);
  let location: z.output<typeof StripeLocation>;
  try {
    location = await stripe.request(
      StripeLocation,
      'POST',
      '/v1/terminal/locations',
      {
        display_name: event.name.slice(0, 100),
        address: {
          line1: address.line1,
          city: address.city,
          postal_code: address.postalCode,
          country: 'ES',
          ...(address.state === undefined ? {} : { state: address.state }),
        },
        metadata: { [METADATA_KEYS.eventId]: event.id },
      },
      { idempotencyKey: key },
    );
  } catch (error) {
    throw toStripeProblem(error);
  }
  await updateEvent(db, event.id, { stripeLocationId: location.id }, new Date().toISOString());
  return location.id;
}

/**
 * After the venue address (or the name) changes: moves the event's existing Location to the new address, so Tap to
 * Pay keeps working with the same Location and connection tokens. Nothing to do while there's no Location yet (it's
 * made from the new address on first use), or with Stripe off. An address Stripe couldn't take is refused before
 * anything is saved: `validation`. Clearing the address keeps the Location as it is.
 */
export async function moveLocation(
  config: Config,
  event: EventRecord,
  change: { readonly venueAddress?: string | null; readonly name?: string },
): Promise<void> {
  const locationId = event.stripeLocationId;
  if (locationId === undefined || config.stripe === undefined) return;
  const text = change.venueAddress ?? undefined;
  const addressChanged = text !== undefined && text !== event.venueAddress;
  const nameChanged = change.name !== undefined && change.name !== event.name;
  if (!addressChanged && !nameChanged) return;
  const address = text === undefined ? undefined : parseVenueAddress(text);
  if (addressChanged && address === undefined) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['venueAddress'], message: 'Needs a street, a postal code and a town' }],
    });
  }
  const name = change.name ?? event.name;
  try {
    await client(config).request(
      StripeLocation,
      'POST',
      `/v1/terminal/locations/${encodeURIComponent(locationId)}`,
      {
        display_name: name.slice(0, 100),
        ...(address === undefined || !addressChanged
          ? {}
          : {
              address: {
                line1: address.line1,
                city: address.city,
                postal_code: address.postalCode,
                country: 'ES',
                ...(address.state === undefined ? {} : { state: address.state }),
              },
            }),
      },
      // A fresh key per change: setting absolute values is harmless to repeat, but a key reused within Stripe's 24 h
      // would replay an old answer, so moving A → B → A wouldn't move it back.
      { idempotencyKey: `comandes:location-update:${crypto.randomUUID()}` },
    );
  } catch (error) {
    throw toStripeProblem(error);
  }
}

async function addressKey(eventId: EventId, address: VenueAddress): Promise<string> {
  const text = JSON.stringify([address.line1, address.city, address.postalCode, address.state ?? '']);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const hex = [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `comandes:location:${eventId}:${hex}`;
}

/** A connection token for the Stripe Terminal SDK, scoped to the event's Location. */
export async function createConnectionToken(config: Config, locationId: string): Promise<string> {
  try {
    const token = await client(config).request(StripeConnectionToken, 'POST', '/v1/terminal/connection_tokens', {
      location: locationId,
    });
    return token.secret;
  } catch (error) {
    throw toStripeProblem(error);
  }
}

export type TerminalInfoView = z.output<typeof TerminalInfo>;

/**
 * Whether Tap to Pay can be used on this platform: Stripe must be on, the platform supported (never the web) and
 * approved (`TAP_TO_PAY_PLATFORMS`), and the event must have a Location. The Location is made here if it can be.
 */
export async function terminalInfo(
  db: D1Database,
  config: Config,
  event: EventRecord,
  platform: DevicePlatform,
): Promise<TerminalInfoView> {
  if (config.stripe === undefined) return { tapToPay: { kind: 'disabled', reason: 'switchedOff' } };
  if (platform === 'web') return { tapToPay: { kind: 'disabled', reason: 'unsupportedPlatform' } };
  const locationId = await ensureLocation(db, config, event);
  if (locationId === undefined) return { tapToPay: { kind: 'disabled', reason: 'noLocation' } };
  if (!config.tapToPayPlatforms.includes(platform)) {
    return { locationId, tapToPay: { kind: 'disabled', reason: 'notApproved' } };
  }
  return { locationId, tapToPay: { kind: 'enabled' } };
}

/** The event a Terminal Location belongs to (for payments taken in Stripe's own Terminal app). */
export async function eventIdForLocation(db: D1Database, locationId: string): Promise<EventId | undefined> {
  const row = await first(db, z.object({ id: EventIdSchema }), 'SELECT id FROM events WHERE stripe_location_id = ?', [
    locationId,
  ]);
  return row?.id;
}
