import { useState } from 'react';

import {
  api,
  errorMessage,
  keys,
  newIdempotencyKey,
  optimisticUpdate,
  queryClient,
  restoreSnapshot,
  toApiError,
  useOnline,
  type ApiError,
  type Me,
} from '@/api';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { toast } from '@/ui';

/** What `useSetPin().save` answers: saved, refused (the toast already said why), or not tried (no connection). */
export type SetPinResult = 'saved' | 'failed' | 'offline';

/**
 * Setting my PIN (`PUT /me/pin`), online only. Not a `defineMutation`: a paused or in-flight mutation is persisted
 * with its variables (MMKV, or localStorage on the web), and a PIN must never be stored (security review M1). So it's
 * a direct call, as approvals are: offline it isn't tried and says «Cal connexió»; online, `hasPin` turns true at
 * once and goes back with a toast if the API refuses (a trivial PIN such as 1234) or the call fails.
 */
export function useSetPin(): {
  readonly save: (pin: string) => Promise<SetPinResult>;
  readonly busy: boolean;
} {
  const online = useOnline();
  const [busy, setBusy] = useState(false);

  const save = async (pin: string): Promise<SetPinResult> => {
    if (!online) {
      haptics.warning();
      toast.error(t.pin.needsConnection);
      return 'offline';
    }
    setBusy(true);
    const snapshot = await optimisticUpdate<Me>(queryClient, keys.me(), (me) =>
      me === undefined ? undefined : { ...me, member: { ...me.member, hasPin: true, pinLocked: false } },
    );
    try {
      await api.me.setPin({ body: { pin } }, { idempotencyKey: newIdempotencyKey() });
      return 'saved';
    } catch (error) {
      restoreSnapshot(queryClient, snapshot);
      const apiError: ApiError = toApiError(error);
      haptics.error();
      toast.error(errorMessage(apiError));
      return 'failed';
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: keys.me() });
    }
  };

  return { save, busy };
}
