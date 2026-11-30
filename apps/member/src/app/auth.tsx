import { Redirect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import type { ReactNode } from 'react';

// The OAuth redirect (`<origin>/auth` on the web, `comandes://auth` on native). On the web this page loads inside the
// sign-in popup: it hands the result back to the window that opened it, which closes it.
WebBrowser.maybeCompleteAuthSession();

export default function AuthRedirect(): ReactNode {
  return <Redirect href="/" />;
}
