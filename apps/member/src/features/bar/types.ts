import type { z } from 'zod';

import type {
  ApprovalIssued as ApprovalIssuedSchema,
  RosterMember as RosterMemberSchema,
  SharedDeviceEnrolled as SharedDeviceEnrolledSchema,
  Station as StationSchema,
} from '@comandes/contract';
import type { Action, ApprovalToken, EventId, MemberId, OrderId, StationId } from '@comandes/domain';

import type { Api } from '@/api';

/** The API's resources the bar view uses, as parsed (branded ids and cents). */
export type Station = z.output<typeof StationSchema>;
export type RosterMember = z.output<typeof RosterMemberSchema>;
export type ApprovalIssued = z.output<typeof ApprovalIssuedSchema>;
export type SharedDeviceEnrolled = z.output<typeof SharedDeviceEnrolledSchema>;

/**
 * The part of the typed client (`@comandes/client`, shaped like the contract) the bar view calls. The app passes the
 * real client; the demo (`/dev/bar`) and the tests pass a fake with the same signatures (fake.ts).
 */
export interface BarClient {
  readonly orders: Pick<Api['orders'], 'markTicketReady' | 'undoTicketReady' | 'handOver'>;
  readonly events: Pick<Api['events'], 'setCustomerOrdering'>;
  readonly approvals: Pick<Api['approvals'], 'create'>;
  readonly devices: Pick<Api['devices'], 'enrollShared'>;
}

/** Who did it, on a shared device: kept with the change, so a change sent later still names its member. */
export interface Acted {
  readonly actingMember?: MemberId;
}

export interface TicketInput extends Acted {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly stationId: StationId;
}

export interface HandOverInput extends Acted {
  readonly eventId: EventId;
  readonly orderId: OrderId;
}

export interface CustomerOrderingInput extends Acted {
  readonly eventId: EventId;
  readonly paused: boolean;
  readonly approval?: ApprovalToken;
}

export interface ApprovalRequest {
  readonly action: Action;
  readonly eventId: EventId;
  readonly targetId?: string;
}

export interface EnrolInput {
  readonly eventId: EventId;
  readonly stationId: StationId;
  readonly name: string;
}
