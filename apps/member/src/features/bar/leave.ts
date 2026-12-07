import type { EventId } from '@comandes/domain';

import { errorMessage, keys, newIdempotencyKey, queryClient, toApiError, type Me } from '@/api';
import { forgetSession } from '@/auth/session';
import { haptics } from '@/platform/haptics';
import { confirm, toast } from '@/ui';

import { requestApproval } from './Approval.tsx';
import { revokeThisDevice } from './commands.ts';
import { barClient } from './source.ts';
import { clearActingMember, currentActingMember } from './stores.ts';
import { tb } from './strings.ts';

/**
 * «Sortir del mode tauleta», on the shared device itself (screens.md › Bar view): the way out a manager finds at the
 * foot of the name picker, without another device. It asks first, then a manager's PIN (`device.revoke` on this
 * device), as every manager change on a shared device (`guardChange`'s order). The device then revokes itself in the
 * manager's name (`DELETE /devices/{deviceId}`, which ends its session at once), forgets everything here as signing
 * out does, and the sign-in screen follows.
 *
 * Not a persisted mutation: it needs the API's answer before anything else happens (as enrolling does), and the PIN
 * already needs the connection. A change still waiting to go out stops it, so no sale or «Llest» is ever dropped.
 */
export async function leaveTabletMode(eventId: EventId): Promise<void> {
  const device = queryClient.getQueryData<Me>(keys.me())?.device;
  if (device?.kind !== 'shared') return;
  if (!nothingPending()) return;
  const yes = await confirm({
    title: tb.leave.ask,
    message: tb.leave.askDetail,
    confirmLabel: tb.leave.confirm,
    tone: 'danger',
  });
  if (!yes) return;
  const acting = currentActingMember(eventId);
  const outcome = await requestApproval({
    action: 'device.revoke',
    eventId,
    targetId: device.id,
    title: tb.leave.approvalTitle,
    detail: tb.leave.approvalDetail,
    ...(acting === undefined ? {} : { askedBy: { memberId: acting.memberId, shortName: acting.shortName } }),
  });
  if (outcome === undefined) return;
  if (!nothingPending()) return;
  try {
    await revokeThisDevice(
      barClient(),
      { deviceId: device.id, approval: outcome.approval, actingMember: outcome.approverId },
      { idempotencyKey: newIdempotencyKey() },
    );
  } catch (error) {
    haptics.error();
    toast.error(errorMessage(toApiError(error)));
    return;
  }
  haptics.success();
  toast.show({ message: tb.leave.done });
  clearActingMember(eventId);
  await forgetSession();
}

/** Whether every change made here already reached the API. If not, says so and waits for a later tap. */
function nothingPending(): boolean {
  if (queryClient.isMutating() === 0) return true;
  haptics.warning();
  toast.error(tb.leave.pending);
  return false;
}
