import { useQuery } from '@tanstack/react-query';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';

import type { Action, ApprovalToken, EventId, MemberId } from '@comandes/domain';

import { errorMessage, keys, queryClient, toApiError, type Me } from '@/api';
import { useMe } from '@/auth/session';
import { useActingMember } from '@/features/bar/stores';
import { haptics } from '@/platform/haptics';
import { useOptionalEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Avatar, confirm, PinPad, PressableScale, Sheet, Text } from '@/ui';

import { backend, usingFake } from './data/backend.ts';
import { rosterQuery } from './data/queries.ts';
import type { RosterMember } from './data/types.ts';
import { m } from './strings.ts';

/**
 * Manager actions (domain.md › Who may do what): every change asks first, as the spec says, and on a shared device
 * also asks a manager for their PIN, which gives a one-use approval (`Comandes-Approval`). On a personal device the
 * member's own role is enough.
 *
 *     const guard = await guardChange({ title: m.menu.soldOutAsk(name), action: 'menu.edit', eventId, targetId });
 *     if (guard === null) return;              // they said no, or closed the PIN pad
 *     update.mutate({ eventId, entryId, patch, ...guard });
 *
 * W8 owns the bar view's PIN pad; this is the same flow for the manager tools, kept here so the manager screens
 * work on the bar's tablet too.
 */
export interface Guard {
  readonly approval?: ApprovalToken;
}

export interface GuardOptions {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel?: string;
  readonly tone?: 'primary' | 'danger';
  readonly action: Action;
  readonly eventId?: EventId;
  readonly targetId?: string;
  /** Skip the question (the change was already confirmed in a sheet), and only ask for the PIN when needed. */
  readonly confirmed?: boolean;
}

/** Whether this device is a shared device (the bar's tablet), as `GET /me` says. */
export function onSharedDevice(): boolean {
  return queryClient.getQueryData<Me>(keys.me())?.device.kind === 'shared';
}

export async function guardChange(options: GuardOptions): Promise<Guard | null> {
  if (options.confirmed !== true) {
    const yes = await confirm({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      ...(options.confirmLabel === undefined ? {} : { confirmLabel: options.confirmLabel }),
      ...(options.tone === undefined ? {} : { tone: options.tone }),
    });
    if (!yes) return null;
  }
  if (!onSharedDevice()) return {};
  const approval = await requestApproval({
    action: options.action,
    ...(options.eventId === undefined ? {} : { eventId: options.eventId }),
    ...(options.targetId === undefined ? {} : { targetId: options.targetId }),
  });
  return approval === null ? null : { approval };
}

/** The call options a guarded mutation passes: its key, and the approval when there is one. */
export function guarded(idempotencyKey: string, guard: Guard): { idempotencyKey: string; approval?: ApprovalToken } {
  return guard.approval === undefined ? { idempotencyKey } : { idempotencyKey, approval: guard.approval };
}

// The PIN pad --------------------------------------------------------------------------------------------------------

interface ApprovalRequest {
  readonly action: Action;
  readonly eventId?: EventId;
  readonly targetId?: string;
  readonly resolve: (approval: ApprovalToken | null) => void;
}

let pending: ApprovalRequest | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function requestApproval(request: Omit<ApprovalRequest, 'resolve'>): Promise<ApprovalToken | null> {
  pending?.resolve(null);
  return new Promise((resolve) => {
    pending = { ...request, resolve };
    emit();
  });
}

function settle(approval: ApprovalToken | null): void {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(approval);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): ApprovalRequest | null => pending;

/** Mount once per stack that makes manager changes (the manage and admin layouts). */
export function ApprovalHost(): ReactNode {
  const request = useSyncExternalStore(subscribe, read, read);
  if (request === null) return null;
  return <ApprovalSheet request={request} />;
}

function ApprovalSheet({ request }: { readonly request: ApprovalRequest }): ReactNode {
  const { me } = useMe();
  const eventId = request.eventId ?? me?.device.eventId;
  return eventId === undefined ? (
    <Sheet
      open
      onClose={() => {
        settle(null);
      }}
      title={m.guard.title}
    >
      <Text variant="sub">{m.guard.noManagers}</Text>
    </Sheet>
  ) : (
    <ApprovalPad request={request} eventId={eventId} />
  );
}

function ApprovalPad({
  request,
  eventId,
}: {
  readonly request: ApprovalRequest;
  readonly eventId: EventId;
}): ReactNode {
  const { colors } = useTheme();
  const roster = useQuery(rosterQuery(eventId));
  const managers = (roster.data ?? []).filter((member) => member.manager && member.hasPin);
  const [approver, setApprover] = useState<RosterMember | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const submit = async (memberId: MemberId, pin: string): Promise<void> => {
    setBusy(true);
    try {
      const issued = await backend.approvals.create({
        body: {
          memberId,
          pin,
          action: request.action,
          eventId,
          ...(request.targetId === undefined ? {} : { targetId: request.targetId }),
        },
      });
      haptics.success();
      settle(issued.approval);
    } catch (failure) {
      setError(errorMessage(toApiError(failure)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={() => {
        settle(null);
      }}
      title={m.guard.title}
    >
      {approver === undefined ? (
        <View style={{ gap: 12 }}>
          <Text variant="h">{m.guard.pick}</Text>
          {managers.length === 0 && !roster.isPending ? <Text variant="sub">{m.guard.noManagers}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {managers.map((member) => (
              <PressableScale
                key={member.id}
                accessibilityLabel={member.name}
                onPress={() => {
                  setError(undefined);
                  setApprover(member);
                }}
                style={{
                  width: 96,
                  minHeight: 96,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  borderRadius: 22,
                  backgroundColor: colors.surface2,
                }}
              >
                <Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={48} />
                <Text variant="bodyStrong" numberOfLines={1}>
                  {member.shortName}
                </Text>
              </PressableScale>
            ))}
          </View>
        </View>
      ) : (
        <View style={{ gap: 12, alignItems: 'center' }}>
          <Text variant="h">{m.guard.pin(approver.shortName)}</Text>
          <PinPad
            size="compact"
            busy={busy}
            error={error}
            onComplete={(pin) => {
              void submit(approver.id, pin);
            }}
          />
        </View>
      )}
    </Sheet>
  );
}

// Who may use the tools ---------------------------------------------------------------------------------------------

/**
 * On a shared device the session is the manager who enrolled it, but whoever is using it picked their name without a
 * PIN. So there the tools stay behind «Cal un responsable» until a manager types their PIN (`unlockManagerTools`),
 * for as long as the same member is picked. Each change still asks for a PIN (`guardChange`): this only opens the
 * screens. In memory only: a restart locks them again.
 */
interface Unlocked {
  readonly eventId: EventId;
  readonly actingMemberId: MemberId | undefined;
  readonly approverId: MemberId;
}

let unlocked: Unlocked | null = null;
const unlockListeners = new Set<() => void>();

function subscribeUnlocked(listener: () => void): () => void {
  unlockListeners.add(listener);
  return () => {
    unlockListeners.delete(listener);
  };
}

const readUnlocked = (): Unlocked | null => unlocked;

export function unlockManagerTools(value: Unlocked): void {
  unlocked = value;
  for (const listener of unlockListeners) listener();
}

/**
 * Whether the member using this device may use the manager tools of the current event, whether they're an admin, and
 * whether this is a shared device:
 * - a personal device: the member manages the event, or is an admin;
 * - a shared device: a manager unlocked the tools with their PIN for the member picked now.
 *
 * On the W9 fake (dev builds with `EXPO_PUBLIC_FAKE_MANAGE=1`) everyone is a manager and an admin, so the screens can
 * be looked at whoever the dev sign-in is.
 */
export function useManagerAccess(): { readonly allowed: boolean; readonly admin: boolean; readonly shared: boolean } {
  const event = useOptionalCurrentEvent();
  const { me } = useMe();
  const shared = me?.device.kind === 'shared';
  const eventId = useOptionalEventId() ?? me?.device.eventId;
  const acting = useActingMember(shared ? eventId : undefined);
  const open = useManagerUnlocked(eventId, acting?.memberId);
  const admin = usingFake || me?.member.admin === true;
  if (shared && !usingFake) {
    return { allowed: open, admin, shared };
  }
  return { allowed: usingFake || admin || event?.manager === true, admin, shared };
}

/** The current event's manager flag from `GET /me`, outside an event (admin) undefined. */
function useOptionalCurrentEvent(): { readonly manager: boolean } | undefined {
  const eventId = useOptionalEventId();
  const { me } = useMe();
  if (eventId === undefined) return undefined;
  return { manager: me?.events.find((event) => event.id === eventId)?.manager === true };
}

export function useManagerUnlocked(eventId: EventId | undefined, actingMemberId: MemberId | undefined): boolean {
  const unlock = useSyncExternalStore(subscribeUnlocked, readUnlocked, readUnlocked);
  return unlock !== null && unlock.eventId === eventId && unlock.actingMemberId === actingMemberId;
}
