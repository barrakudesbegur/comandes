import { useQuery } from '@tanstack/react-query';
import { makeRedirectUri, ResponseType, useAuthRequest, type DiscoveryDocument } from 'expo-auth-session';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Platform } from 'react-native';

import {
  adoptSession,
  api,
  authConfigQuery,
  deviceInput,
  devSignIn,
  meQuery,
  queryClient,
  toApiError,
  type ApiError,
} from '@/api';
import { useHoldUpdates } from '@/platform/update-holds';

/**
 * Signing in (ADR 0005): Cloudflare Access is the identity provider, with the authorization-code flow and PKCE. Both
 * buttons («Entra amb Google», «Entra amb el correu») open Access, whose page offers Google for @barrakudesbegur.org
 * accounts and a one-time email code for external members.
 *
 * Access's token endpoint has no CORS, so the app never exchanges the code itself: it sends `{ code, codeVerifier,
 * redirectUri }` to `POST /v1/auth/session`, and the Worker does the exchange and issues comandes' own session
 * (docs/ops/infra.md › Cloudflare Access). Native builds keep the bearer tokens; the web gets a cookie.
 *
 * The redirect is `comandes://auth` on native, `<origin>/auth` on the web (both registered in the Access app).
 *
 * The app stores' reviewers can't use Access, so while the API has a review password (`reviewSignIn` in its config,
 * ADR 0009) the screen also offers a username and password for the one review account.
 */

// The web's redirect page closes the popup and hands the result back to the opener.
WebBrowser.maybeCompleteAuthSession();

export const redirectUri = makeRedirectUri({ scheme: 'comandes', path: 'auth' });

/**
 * Used until `GET /auth/config` answers: the Access app's public settings (docs/ops/infra.md), so the buttons work
 * even before the API has been reached once. Neither is a secret.
 */
const FALLBACK = {
  issuer:
    'https://barrakudesbegur.cloudflareaccess.com/cdn-cgi/access/sso/oidc/01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1',
  clientId: '01bd92a881670cf97f5d912c1c11f66542f664421427b53bbad4b30801ef7dc1',
} as const;

function discoveryFor(issuer: string): DiscoveryDocument {
  return { authorizationEndpoint: `${issuer}/authorization`, tokenEndpoint: `${issuer}/token` };
}

function deviceName(): string | undefined {
  if (Platform.OS === 'web') return undefined;
  return Device.deviceName ?? Device.modelName ?? undefined;
}

export type SignInState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | { readonly kind: 'failed'; readonly error: ApiError | 'cancelled'; readonly review?: true };

async function finishSignIn(run: () => Promise<Parameters<typeof adoptSession>[0]>): Promise<void> {
  const session = await run();
  await adoptSession(session);
  await queryClient.invalidateQueries({ queryKey: meQuery().queryKey });
}

export function useSignIn(): {
  readonly state: SignInState;
  readonly ready: boolean;
  readonly signIn: () => void;
  readonly devSignIn: (email: string) => void;
  /** Whether the API offers the app stores' reviewer sign-in (ADR 0009). */
  readonly reviewAvailable: boolean;
  readonly reviewSignIn: (username: string, password: string) => void;
} {
  const config = useQuery(authConfigQuery());
  const issuer = config.data?.issuer ?? FALLBACK.issuer;
  const clientId = config.data?.clientId ?? FALLBACK.clientId;
  const [state, setState] = useState<SignInState>({ kind: 'idle' });
  // Signing in (Access in the browser, then the code exchange): a reload would lose the code.
  useHoldUpdates(state.kind === 'working');
  const [request, , promptAsync] = useAuthRequest(
    {
      clientId,
      redirectUri,
      scopes: ['openid', 'email', 'profile'],
      responseType: ResponseType.Code,
      usePKCE: true,
    },
    discoveryFor(issuer),
  );

  const signIn = (): void => {
    if (request === null) return;
    setState({ kind: 'working' });
    void (async () => {
      try {
        const result = await promptAsync({ windowFeatures: { width: 520, height: 720 } });
        if (result.type !== 'success') {
          setState({ kind: 'failed', error: 'cancelled' });
          return;
        }
        const code = result.params['code'];
        const verifier = request.codeVerifier;
        if (code === undefined || verifier === undefined) throw new Error('Access returned no code');
        await finishSignIn(() =>
          api.auth.createSession({
            body: {
              code,
              codeVerifier: verifier,
              redirectUri,
              device: { ...deviceInput(deviceName()), appVersion: Constants.expoConfig?.version ?? '0' },
            },
          }),
        );
        setState({ kind: 'idle' });
      } catch (error) {
        setState({ kind: 'failed', error: toApiError(error) });
      }
    })();
  };

  const signInForDev = (email: string): void => {
    setState({ kind: 'working' });
    void (async () => {
      try {
        await finishSignIn(() => devSignIn(email));
        setState({ kind: 'idle' });
      } catch (error) {
        setState({ kind: 'failed', error: toApiError(error) });
      }
    })();
  };

  const reviewSignIn = (username: string, password: string): void => {
    setState({ kind: 'working' });
    void (async () => {
      try {
        await finishSignIn(() =>
          api.auth.createReviewSession({
            body: {
              username,
              password,
              device: { ...deviceInput(deviceName()), appVersion: Constants.expoConfig?.version ?? '0' },
            },
          }),
        );
        setState({ kind: 'idle' });
      } catch (error) {
        setState({ kind: 'failed', error: toApiError(error), review: true });
      }
    })();
  };

  return {
    state,
    ready: request !== null,
    signIn,
    devSignIn: signInForDev,
    reviewAvailable: config.data?.reviewSignIn === true,
    reviewSignIn,
  };
}
