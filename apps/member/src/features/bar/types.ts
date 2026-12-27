import type { z } from 'zod';

import type {
  ApprovalIssued as ApprovalIssuedSchema,
  RosterMember as RosterMemberSchema,
  SharedDeviceEnrolled as SharedDeviceEnrolledSchema,
  Station as StationSchema,
} from '@comandes/contract';
import type {
  ApprovalAction,
  ApprovalToken,
  DeviceId,
  EventId,
  LineId,
  MemberId,
  OrderId,
  StationId,
} from '@comandes/domain';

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
  readonly menu: Pick<Api['menu'], 'updateEntry' | 'setBoard'>;
  readonly orders: Pick<Api['orders'], 'markTicketReady' | 'undoTicketReady' | 'handOver' | 'dispatch'>;
  readonly events: Pick<Api['events'], 'setCustomerOrdering'>;
  readonly approvals: Pick<Api['approvals'], 'create'>;
  readonly devices: Pick<Api['devices'], 'enrollShared' | 'revoke'>;
}

/** Who did it, on a shared device: kept with the change, so a change sent later still names its member. */
export interface Acted {
  readonly actingMember?: MemberId;
}

export interface TicketInput extends Acted {
  /** A full delivery card also sends the tray. Absent for older queued taps and for partial readiness. */
  readonly dispatch?: true;
  /** An undo applies to the specific ready revision shown, even if it is replayed offline. */
  readonly version?: number;
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly stationId: StationId;
  /** Only these lines: part of the ticket (ADR 0010). Left out, all of it. */
  readonly lineIds?: readonly LineId[];
}

export interface HandOverInput extends Acted {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  /** Only these lines: the part that's ready here. Left out, everything ready. */
  readonly lineIds?: readonly LineId[];
}

export interface DispatchInput extends Acted {
  readonly undo?: true;
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly version: number;
}

export interface CustomerOrderingInput extends Acted {
  readonly eventId: EventId;
  readonly paused: boolean;
  readonly approval?: ApprovalToken;
}

export interface ApprovalRequest {
  readonly action: ApprovalAction;
  readonly eventId: EventId;
  readonly targetId?: string;
}

/**
 * «Sortir del mode tauleta»: this shared device ends itself, with a manager's approval for `device.revoke` on it. The
 * approver is who acts, so the audit log has the manager, verified by their PIN.
 */
export interface LeaveInput {
  readonly deviceId: DeviceId;
  readonly approval: ApprovalToken;
  readonly actingMember: MemberId;
}

export interface EnrolInput {
  readonly eventId: EventId;
  readonly stationId: StationId;
  readonly name: string;
}
