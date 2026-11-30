import {
  requestNeededAndroidPermissions,
  StripeTerminalProvider,
  useStripeTerminal,
  type StripeError,
} from '@stripe/stripe-terminal-react-native';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { z } from 'zod';

import { meQuery, toApiError } from '@/api';

import { terminalQuery } from '../data/queries.ts';
import { sellingApi } from '../data/source.ts';
import { s } from '../strings.ts';
import { TapError, TapToPayContext, type TapStatus, type TapToPay } from './context.ts';
import { showAppleEducation } from './education.ts';
import { describeTapError } from './tap-errors.ts';
import type { TapToPayProviderProps } from './TapToPayProvider.tsx';

/**
 * Tap to Pay on iPhone and Android, with Stripe Terminal (docs/ops/infra.md › Tap to Pay requirements):
 * - only in builds with the switch (`TAP_TO_PAY_IOS` / `TAP_TO_PAY_ANDROID`, app.config.ts › extra.tapToPay), and only
 *   where `GET /events/{id}/terminal` says it's enabled for this platform and app version;
 * - connection tokens from the API (`POST /terminal/connection-token`, scoped to the event's Location);
 * - it warms up at launch: initialize, check the phone supports it, then connect the local reader at the event's
 *   Location in the background, and again when the app comes back to the foreground;
 * - Apple's terms: only an admin may accept them (`tosAcceptancePermitted`), the first time;
 * - Apple's «How to Tap» screens from the settings (education.ts);
 * - the charge sheet collects and processes the `card_present` PaymentIntent the API created.
 *
 * Every Stripe error becomes a few Catalan words (tap-errors.ts), with Datàfon or QR suggested when it can't work.
 */
const BuildSwitch = z.union([z.boolean(), z.object({ ios: z.boolean(), android: z.boolean() })]).catch(false);

function enabledInBuild(): boolean {
  const flag = BuildSwitch.parse(Constants.expoConfig?.extra?.['tapToPay']);
  if (typeof flag === 'boolean') return flag;
  return Platform.OS === 'ios' ? flag.ios : Platform.OS === 'android' ? flag.android : false;
}

const BUILD_HAS_TAP_TO_PAY = enabledInBuild();
const SIMULATED = __DEV__ && process.env.EXPO_PUBLIC_TAP_TO_PAY_SIMULATED === '1';
/** What the customer's card statement and Apple's sheet call us. */
const MERCHANT_NAME = 'Barrakudes';

function tapError(error: StripeError): TapError {
  const readerName = error.metadata['tapToPayReaderErrorName'];
  return new TapError(
    error.code,
    describeTapError(error.code, typeof readerName === 'string' ? readerName : undefined),
  );
}

export function TapToPayProvider({ eventId, children }: TapToPayProviderProps): ReactNode {
  if (!BUILD_HAS_TAP_TO_PAY) return children;
  const tokenProvider = async (): Promise<string> => {
    try {
      return (await sellingApi().payments.createConnectionToken({ body: { eventId } })).secret;
    } catch (error) {
      throw toApiError(error);
    }
  };
  return (
    <StripeTerminalProvider
      tokenProvider={tokenProvider}
      logLevel="error"
      localeConfig={{ type: 'cardLanguagePreferenceIfAvailable' }}
    >
      <Controller eventId={eventId}>{children}</Controller>
    </StripeTerminalProvider>
  );
}

function Controller({ eventId, children }: TapToPayProviderProps): ReactNode {
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const terminal = useQuery(terminalQuery(eventId, platform, Constants.expoConfig?.version));
  const admin = useQuery(meQuery()).data?.member.admin === true;
  const [status, setStatus] = useState<TapStatus>({ kind: 'idle' });
  const [initialized, setInitialized] = useState(false);

  const sdk = useStripeTerminal({
    onDidStartReaderReconnect: () => {
      setStatus({ kind: 'connecting' });
    },
    onDidSucceedReaderReconnect: () => {
      setStatus({ kind: 'ready' });
    },
    onDidFailReaderReconnect: () => {
      setStatus({ kind: 'idle' });
    },
    onDidDisconnect: () => {
      setStatus((current) => (current.kind === 'ready' ? { kind: 'idle' } : current));
    },
  });

  const info = terminal.data;
  const locationId = info?.locationId;
  const gate: TapStatus | undefined =
    info === undefined
      ? undefined
      : info.tapToPay.kind === 'disabled'
        ? { kind: 'disabled', reason: info.tapToPay.reason }
        : locationId === undefined
          ? { kind: 'disabled', reason: 'noLocation' }
          : undefined;

  const connect = async (allowTerms: boolean): Promise<void> => {
    if (locationId === undefined) {
      throw new TapError('NOT_CONNECTED_TO_READER', describeTapError('NOT_CONNECTED_TO_READER'));
    }
    setStatus({ kind: 'connecting' });
    try {
      if (!initialized) {
        const init = await sdk.initialize();
        if (init.error !== undefined) throw tapError(init.error);
        setInitialized(true);
        if (init.reader !== undefined) {
          setStatus({ kind: 'ready' });
          return;
        }
      }
      if (Platform.OS === 'android') {
        const permissions = await requestNeededAndroidPermissions({
          accessFineLocation: {
            title: s.tap.title,
            message: "La ubicació cal per cobrar amb targeta a l'esdeveniment.",
            buttonPositive: s.tapSettings.understood,
          },
        });
        if (permissions.error !== null) {
          throw new TapError('LOCATION_SERVICES_DISABLED', describeTapError('LOCATION_SERVICES_DISABLED'));
        }
      }
      const support = await sdk.supportsReadersOfType({
        deviceType: 'tapToPay',
        discoveryMethod: 'tapToPay',
        simulated: SIMULATED,
      });
      if (support.error !== undefined) throw tapError(support.error);
      const connected = await sdk.easyConnect({
        discoveryMethod: 'tapToPay',
        locationId,
        simulated: SIMULATED,
        merchantDisplayName: MERCHANT_NAME,
        tosAcceptancePermitted: allowTerms,
        autoReconnectOnUnexpectedDisconnect: true,
      });
      if (connected.error !== undefined) throw tapError(connected.error);
      setStatus({ kind: 'ready' });
    } catch (error) {
      const failure =
        error instanceof TapError
          ? error
          : new TapError('UNEXPECTED_SDK_ERROR', describeTapError('UNEXPECTED_SDK_ERROR'));
      const { info: described } = failure;
      setStatus(
        described.kind === 'unsupported'
          ? { kind: 'unsupported', info: described }
          : described.kind === 'terms'
            ? { kind: 'needsTerms', canAccept: admin, info: described }
            : { kind: 'failed', info: described },
      );
      throw failure;
    }
  };

  const ready = gate === undefined && info !== undefined;

  // Warm up at launch, and when the app comes back without a reader.
  useEffect(() => {
    if (!ready) return undefined;
    // Off the effect's own tick: connecting updates the status.
    const warmUp = status.kind === 'idle' ? setTimeout(() => void connect(admin).catch(() => undefined), 0) : undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (
        state === 'active' &&
        status.kind !== 'ready' &&
        status.kind !== 'connecting' &&
        status.kind !== 'unsupported'
      ) {
        void connect(admin).catch(() => undefined);
      }
    });
    return () => {
      if (warmUp !== undefined) clearTimeout(warmUp);
      subscription.remove();
    };
  });

  const value: TapToPay = {
    status: gate ?? (info === undefined ? { kind: 'idle' } : status),
    prepare: async () => {
      if (gate !== undefined) throw new TapError('UNSUPPORTED_OPERATION', describeTapError('UNSUPPORTED_OPERATION'));
      if (status.kind !== 'ready') await connect(admin);
    },
    collect: async (clientSecret) => {
      if (status.kind !== 'ready') await connect(admin);
      const retrieved = await sdk.retrievePaymentIntent(clientSecret);
      if (retrieved.error !== undefined) throw tapError(retrieved.error);
      const processed = await sdk.processPaymentIntent({ paymentIntent: retrieved.paymentIntent });
      if (processed.error !== undefined) throw tapError(processed.error);
      const state = processed.paymentIntent.status;
      if (state !== 'succeeded' && state !== 'requiresCapture' && state !== 'processing') {
        throw new TapError('DECLINED_BY_READER', describeTapError('DECLINED_BY_READER'));
      }
    },
    cancel: async () => {
      await sdk.cancelProcessPaymentIntent().catch(() => undefined);
    },
    acceptTerms: () => connect(true),
    showEducation: showAppleEducation,
  };

  return <TapToPayContext value={value}>{children}</TapToPayContext>;
}
