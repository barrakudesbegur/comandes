import type { DeviceKind, EventStatus, Identification, MemberKind, MemberStatus, Role } from './enums.ts';
import type { EventId, MemberId } from './ids.ts';
import type { Timestamp } from './order.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * Who may do what (domain.md › Who may do what). Every action needs a level:
 * - `member`: everyday work, any member at an open event;
 * - `manager`: a manager of the event, or an admin;
 * - `admin`: things that span events.
 * On a shared device the acting member isn't verified, so manager and admin actions need a one-use approval from a
 * manager's (or admin's) PIN. The approval works on a personal device too, for a member who isn't a manager.
 */
export type Level = 'member' | Role;

interface ActionRule {
  readonly level: Level;
  /** The event statuses the action is allowed in. Absent for actions that aren't about one event. */
  readonly eventStatuses?: readonly EventStatus[];
}

const OPEN: readonly EventStatus[] = ['open'];
const PREPARING: readonly EventStatus[] = ['draft', 'open'];
const OPEN_OR_CLOSED: readonly EventStatus[] = ['open', 'closed'];
const ANY: readonly EventStatus[] = ['draft', 'open', 'closed'];

export const ACTION_RULES = {
  // Everyday work, at an open event
  'stock.count': { level: 'member', eventStatuses: OPEN },
  'order.place': { level: 'member', eventStatuses: OPEN },
  'order.giveAway': { level: 'member', eventStatuses: OPEN },
  'order.markTicketReady': { level: 'member', eventStatuses: OPEN },
  'order.undoTicketReady': { level: 'member', eventStatuses: OPEN },
  'order.take': { level: 'member', eventStatuses: OPEN },
  // «Portar-la» (ADR 0014): whoever may take deliveries may turn a pickup into one
  'order.bring': { level: 'member', eventStatuses: OPEN },
  'order.changeHandover': { level: 'member', eventStatuses: OPEN },
  // «Cobrar abans» and «Preparar igualment» (ADR 0018): the bar trusts or not, whoever is there
  'order.hold': { level: 'member', eventStatuses: OPEN },
  'order.goCollect': { level: 'member', eventStatuses: OPEN },
  'order.release': { level: 'member', eventStatuses: OPEN },
  'order.handOver': { level: 'member', eventStatuses: OPEN },
  'order.cancelUnpaid': { level: 'member', eventStatuses: OPEN },
  'order.rejectUnpaid': { level: 'member', eventStatuses: OPEN },
  'order.removeLineIdCheckFailed': { level: 'member', eventStatuses: OPEN },
  'order.removeUnpaidLine': { level: 'member', eventStatuses: OPEN },
  'payment.take': { level: 'member', eventStatuses: OPEN },
  'order.read': { level: 'member', eventStatuses: ANY },
  'roster.read': { level: 'member', eventStatuses: ANY },
  'metrics.read': { level: 'member', eventStatuses: ANY },
  'cashBox.readOwn': { level: 'member', eventStatuses: ANY },
  // The charge sheet's quick «+ Nou»: a name and a kind, nothing that gives more than «Altres» with a note
  'collaborator.add': { level: 'member', eventStatuses: PREPARING },
  // «Mode tauleta»: whoever is setting up the bar. It gives nothing more: manager actions there still ask for a PIN
  'device.enrollShared': { level: 'member', eventStatuses: PREPARING },

  // Managers of the event
  'refund.create': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'order.cancelPaidOrReady': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'order.removePaidLine': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'order.giveAwayPaidLine': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'menu.edit': { level: 'manager', eventStatuses: ANY },
  'station.edit': { level: 'manager', eventStatuses: ANY },
  'venueMap.edit': { level: 'manager', eventStatuses: ANY },
  'assignments.edit': { level: 'manager', eventStatuses: PREPARING },
  'customerOrdering.pause': { level: 'manager', eventStatuses: OPEN },
  'customer.block': { level: 'manager', eventStatuses: ANY },
  'cashBox.read': { level: 'manager', eventStatuses: ANY },
  'cashBox.setFloat': { level: 'manager', eventStatuses: PREPARING },
  'cashBox.count': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'event.open': { level: 'manager', eventStatuses: ['draft'] },
  'event.close': { level: 'manager', eventStatuses: OPEN },
  'event.reopen': { level: 'manager', eventStatuses: ['closed'] },
  'event.editSettings': { level: 'manager', eventStatuses: ANY },
  'manager.grant': { level: 'manager', eventStatuses: ANY },
  'manager.revoke': { level: 'manager', eventStatuses: ANY },
  // Everyone comandes knows, to pick who to add: a manager, an invitation, someone's tables
  'members.read': { level: 'manager', eventStatuses: ANY },
  'invitation.createForEvent': { level: 'manager', eventStatuses: PREPARING },
  'device.revoke': { level: 'manager', eventStatuses: ANY },
  'metrics.readMoney': { level: 'manager', eventStatuses: ANY },
  'report.read': { level: 'manager', eventStatuses: ANY },
  'sheet.sync': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'unmatchedPayment.attach': { level: 'manager', eventStatuses: OPEN_OR_CLOSED },
  'menu.readPriceHistory': { level: 'manager', eventStatuses: ANY },
  // Collaborators: allowances, edits and removal
  'collaborator.edit': { level: 'manager', eventStatuses: ANY },

  // Admins
  'member.manage': { level: 'admin' },
  'invitation.createAny': { level: 'admin' },
  'catalog.edit': { level: 'admin' },
  'event.create': { level: 'admin' },
  'event.copyFrom': { level: 'admin', eventStatuses: ['draft'] },
  'apiClient.manage': { level: 'admin' },
  'audit.read': { level: 'admin' },
} as const satisfies Record<string, ActionRule>;

export type Action = keyof typeof ACTION_RULES;

/** The v1 PIN API's vocabulary. Corrections never need their own approval. Setup still uses menu.edit. */
export type ApprovalAction = Exclude<Action, 'stock.count'>;

export function isAction(value: string): value is Action {
  return Object.hasOwn(ACTION_RULES, value);
}

export const ACTIONS: readonly Action[] = Object.keys(ACTION_RULES).filter(isAction);

export const APPROVAL_ACTIONS: readonly ApprovalAction[] = ACTIONS.filter((action) => action !== 'stock.count');

export function actionRule(action: Action): ActionRule {
  return ACTION_RULES[action];
}

/** The actions a shared device must ask a PIN for: every manager and admin action. */
export function needsApprovalOnSharedDevice(action: Action): boolean {
  return ACTION_RULES[action].level !== 'member';
}

/** Correcting an existing count during service is everyday work. Starting a count is stock setup. */
export function stockCountAction(
  status: EventStatus | undefined,
  current: number | undefined,
): 'stock.count' | 'menu.edit' {
  return status === 'open' && current !== undefined ? 'stock.count' : 'menu.edit';
}

// Who may work at an event ----------------------------------------------------------------------------------------

export interface MemberAccess {
  readonly id: MemberId;
  readonly kind: MemberKind;
  readonly status: MemberStatus;
  readonly admin: boolean;
  /** For an external member: the events their accepted invitations name, or `permanent`. */
  readonly invitedTo?: readonly EventId[] | 'permanent';
}

/**
 * A barrakudes member can work at any event; an external member only at the events their invitation names, unless an
 * admin made the access permanent. Disabled members can't work anywhere.
 */
export function canWorkAt(member: MemberAccess, eventId: EventId): boolean {
  if (member.status !== 'active') return false;
  if (member.admin || member.kind === 'barrakudes') return true;
  return member.invitedTo === 'permanent' || (member.invitedTo?.includes(eventId) ?? false);
}

// Approvals and PINs ----------------------------------------------------------------------------------------------

/** A one-use approval from a manager's PIN, for one action on one target. */
export interface Approval {
  readonly approverId: MemberId;
  readonly action: Action;
  readonly eventId?: EventId;
  readonly targetId?: string;
  readonly expiresAt: Timestamp;
  readonly usedAt?: Timestamp;
}

/** An approval is short-lived: long enough to finish the action on the pad, not long enough to be reused later. */
export const APPROVAL_TTL_MS = 2 * 60 * 1000;
export const PIN_PATTERN = /^\d{4}$/u;
export const MAX_PIN_FAILURES = 5;

/** PINs nobody should pick. Refused when a PIN is set. */
export function isWeakPin(pin: string): boolean {
  if (!PIN_PATTERN.test(pin)) return true;
  if (/^(\d)\1{3}$/u.test(pin)) return true;
  const ascending = '0123456789';
  const descending = '9876543210';
  return ascending.includes(pin) || descending.includes(pin);
}

/** Whether an approval covers this action now. Used approvals, other actions, other targets and old ones don't. */
export function approvalCovers(
  approval: Approval,
  request: { readonly action: Action; readonly eventId?: EventId; readonly targetId?: string; readonly now: Timestamp },
): boolean {
  if (approval.usedAt !== undefined) return false;
  if (approval.action !== request.action) return false;
  if (approval.eventId !== undefined && approval.eventId !== request.eventId) return false;
  if (approval.targetId !== undefined && approval.targetId !== request.targetId) return false;
  return Date.parse(request.now) < Date.parse(approval.expiresAt);
}

export interface PinState {
  readonly failures: number;
  /** Set after five wrong PINs, until the member logs in again on their own phone. */
  readonly locked: boolean;
}

export const FRESH_PIN_STATE: PinState = { failures: 0, locked: false };

/** Records a PIN attempt. Five wrong ones in a row lock the PIN. A right one clears the count. */
export function recordPinAttempt(
  state: PinState,
  correct: boolean,
): { readonly state: PinState; readonly outcome: Result<'accepted', DomainProblem> } {
  if (state.locked) return { state, outcome: err({ code: 'pinLocked' }) };
  if (correct) return { state: FRESH_PIN_STATE, outcome: ok('accepted') };
  const failures = state.failures + 1;
  if (failures >= MAX_PIN_FAILURES) return { state: { failures, locked: true }, outcome: err({ code: 'pinLocked' }) };
  return {
    state: { failures, locked: false },
    outcome: err({ code: 'pinIncorrect', attemptsLeft: MAX_PIN_FAILURES - failures }),
  };
}

// Authorizing ------------------------------------------------------------------------------------------------------

export interface AuthorizeRequest {
  readonly action: Action;
  /** The member acting: the session's member on a personal device, the acting member on a shared one. */
  readonly member: MemberAccess;
  readonly device: { readonly kind: DeviceKind };
  /** For event-scoped actions. */
  readonly event?: { readonly id: EventId; readonly status: EventStatus };
  /** Whether the member is a manager of that event. */
  readonly isManager: boolean;
  /** A verified approval, already checked with `approvalCovers`, with what its approver may do at the event. */
  readonly approval?: {
    readonly approverId: MemberId;
    readonly approverIsManager: boolean;
    readonly approverIsAdmin: boolean;
  };
}

export interface Authorized {
  readonly memberId: MemberId;
  readonly identification: Identification;
  readonly approverId?: MemberId;
}

/** Decides whether a member may do an action, and how they're identified for the audit log. */
export function authorize(request: AuthorizeRequest): Result<Authorized, DomainProblem> {
  const { action, member, device, event } = request;
  const rule = actionRule(action);
  if (member.status !== 'active') return err({ code: 'forbidden', action });
  if (event !== undefined && !canWorkAt(member, event.id)) return err({ code: 'forbidden', action });
  if (rule.eventStatuses !== undefined) {
    if (event === undefined) return err({ code: 'forbidden', action });
    if (!rule.eventStatuses.includes(event.status)) return err({ code: 'eventNotOpen', eventStatus: event.status });
  }

  const shared = device.kind === 'shared';
  const baseIdentification: Identification = shared ? 'selected' : 'session';
  if (rule.level === 'member') return ok({ memberId: member.id, identification: baseIdentification });

  const holdsLevel = rule.level === 'admin' ? member.admin : member.admin || request.isManager;
  if (holdsLevel && !shared) return ok({ memberId: member.id, identification: 'session' });

  const { approval } = request;
  if (approval !== undefined) {
    const approverHolds =
      rule.level === 'admin' ? approval.approverIsAdmin : approval.approverIsAdmin || approval.approverIsManager;
    if (!approverHolds) return err({ code: 'forbidden', action });
    const identification: Identification = approval.approverId === member.id ? 'pin' : baseIdentification;
    return ok({ memberId: member.id, identification, approverId: approval.approverId });
  }
  return err({ code: 'approvalRequired', action });
}
