import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { useAuthStatus } from '@/auth/session';

/** The entry: signed in, to the event picker (which may skip straight to the only open event); else, to sign in. */
export default function Index(): ReactNode {
  const status = useAuthStatus();
  return <Redirect href={status === 'signedIn' ? '/events' : '/sign-in'} />;
}
