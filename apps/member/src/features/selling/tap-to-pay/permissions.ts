import { permissionsToAsk, type PermissionAsk } from './intro.ts';
import { locationStatus } from './location.ts';
import { notificationsUndecided } from './notify.ts';

/** What the Tap to Pay setup still has to ask on this phone (intro.ts › permissionsToAsk). */
export async function pendingPermissions(): Promise<readonly PermissionAsk[]> {
  const [location, notifications] = await Promise.all([locationStatus(), notificationsUndecided()]);
  return permissionsToAsk(location, notifications);
}
