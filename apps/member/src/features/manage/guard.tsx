import { useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { View } from 'react-native';

import {
  needsApprovalOnSharedDevice,
  type Action,
  type ApprovalToken,
  type EventId,
  type MemberId,
} from '@comandes/domain';

import { errorMessage, keys, queryClient, toApiError, type Me } from '@/api';
import { useMe } from '@/auth/session';
import { useActingMember } from '@/features/bar/stores';
import { haptics } from '@/platform/haptics';
import { useOptionalEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Avatar, confirm, PinPad, PressableScale, Sheet, Text } from '@/ui';
import { useInitialFocusOnWeb } from '@/ui/a11y-state';

import { createApprovalPrompt, type ApprovalPrompt } from './approval.ts';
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

const standalone = createApprovalPrompt();

export async function guardChange(options: GuardOptions, prompt = standalone): Promise<Guard | null> {
  if (options.confirmed !== true) {
    const yes = await confirm({
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      ...(options.confirmLabel === undefined ? {} : { confirmLabel: options.confirmLabel }),
      ...(options.tone === undefined ? {} : { tone: options.tone }),
    });
    if (!yes) return null;
  }
  if (!onSharedDevice() || !needsApprovalOnSharedDevice(options.action)) return {};
  const approval = await prompt.ask({
    action: options.action,
    ...(options.eventId === undefined ? {} : { eventId: options.eventId }),
    ...(options.targetId === undefined ? {} : { targetId: options.targetId }),
  });
  return approval === undefined ? null : { approval };
}

/** The call options a guarded mutation passes: its key, and the approval when there is one. */
export function guarded(idempotencyKey: string, guard: Guard): { idempotencyKey: string; approval?: ApprovalToken } {
  return guard.approval === undefined ? { idempotencyKey } : { idempotencyKey, approval: guard.approval };
}

// The PIN pad --------------------------------------------------------------------------------------------------------

type Request = NonNullable<ReturnType<ApprovalPrompt['current']>>;

/** Mount once per stack for changes made outside a sheet. */
export function ApprovalHost(): ReactNode {
  const request = useSyncExternalStore(standalone.subscribe, standalone.current, standalone.current);
  if (request === null) return null;
  return (
    <Sheet
      open
      onClose={() => {
        standalone.answer(request.id);
      }}
      title={m.guard.title}
    >
      <ApprovalContent key={request.id} prompt={standalone} request={request} />
    </Sheet>
  );
}

/** Keep the PIN in the sheet presenting the form. On iOS its parent can't present another modal over it. */
export function useSheetGuard(open: boolean) {
  const [prompt] = useState(createApprovalPrompt);
  useEffect(() => {
    if (!open) prompt.cancel();
    return prompt.cancel;
  }, [open, prompt]);
  return { prompt, check: (options: GuardOptions) => guardChange(options, prompt) };
}

export function GuardedSheet({
  prompt,
  ...form
}: ComponentProps<typeof Sheet> & { readonly prompt: ApprovalPrompt }): ReactNode {
  const request = useSyncExternalStore(prompt.subscribe, prompt.current, prompt.current);
  if (request === null) return <Sheet {...form} />;
  const cancel = (): void => {
    prompt.answer(request.id);
  };
  return (
    <Sheet
      open={form.open}
      title={m.guard.title}
      onClose={cancel}
      onBack={cancel}
      backLabel={form.title}
      step={{ key: 'approval', depth: (form.step?.depth ?? 0) + 1 }}
    >
      <ApprovalContent key={request.id} prompt={prompt} request={request} />
    </Sheet>
  );
}

function ApprovalContent({
  prompt,
  request,
}: {
  readonly prompt: ApprovalPrompt;
  readonly request: Request;
}): ReactNode {
  const { me } = useMe();
  const eventId = request.question.eventId ?? me?.device.eventId;
  if (eventId === undefined) return <Text variant="sub">{m.guard.noManagers}</Text>;
  return <ApprovalPad prompt={prompt} request={request} eventId={eventId} />;
}

function ApprovalPad({
  prompt,
  request,
  eventId,
}: {
  readonly prompt: ApprovalPrompt;
  readonly request: Request;
  readonly eventId: EventId;
}): ReactNode {
  const { colors } = useTheme();
  const roster = useQuery(rosterQuery(eventId));
  const managers = (roster.data ?? []).filter((member) => member.manager && member.hasPin);
  const [approver, setApprover] = useState<RosterMember | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const pickerRef = useRef<ComponentRef<typeof View>>(null);
  useInitialFocusOnWeb(pickerRef, approver === undefined && managers.length > 0);

  const submit = async (memberId: MemberId, pin: string): Promise<void> => {
    setBusy(true);
    try {
      const issued = await backend.approvals.create({
        body: {
          memberId,
          pin,
          action: request.question.action,
          eventId,
          ...(request.question.targetId === undefined ? {} : { targetId: request.question.targetId }),
        },
      });
      if (prompt.answer(request.id, issued.approval)) haptics.success();
    } catch (failure) {
      setError(errorMessage(toApiError(failure)));
    } finally {
      setBusy(false);
    }
  };

  return approver === undefined ? (
    <View ref={pickerRef} style={{ gap: 12 }}>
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
