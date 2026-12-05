import {
  requestNeededAndroidPermissions,
  StripeTerminalProvider,
  UpdateComponent,
  useStripeTerminal,
  type EasyConnectTapToPayParams,
  type PaymentIntent,
  type StripeError,
  type TestReaderUpdate,
} from '@stripe/stripe-terminal-react-native';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { z } from 'zod';

import { logFailure, meQuery, toApiError } from '@/api';
import { holdUpdates, useHoldUpdates } from '@/platform/update-holds';

import { terminalQuery } from '../data/queries.ts';
import { sellingApi } from '../data/source.ts';
import { s } from '../strings.ts';
import {
  TapError,
  TapToPayContext,
  type TapCard,
  type TapCollectHooks,
  type TapStatus,
  type TapToPay,
} from './context.ts';
import { showAppleEducation } from './education.ts';
import { iphoneCanTapToPay } from './naming.ts';
import { describeTapError } from './tap-errors.ts';
import { TAP_TO_PAY_NAME } from './tap-name.ts';
import type { TapToPayProviderProps } from './TapToPayProvider.tsx';

/**
 * Tap to Pay on iPhone and Android, with Stripe Terminal (docs/ops/infra.md › Tap to Pay requirements; Apple's review
 * guide in docs/ops/tap-to-pay-iphone-review.md):
 * - only in builds with the switch (`TAP_TO_PAY_IOS` / `TAP_TO_PAY_ANDROID`, app.config.ts › extra.tapToPay), only
 *   where `GET /events/{id}/terminal` says it's enabled for this platform and app version, and on iOS only on an
 *   iPhone XS or later (Apple 1.1);
 * - connection tokens from the API (`POST /terminal/connection-token`, scoped to the event's Location);
 * - it warms up when the event opens (at launch the app opens it straight away when it's the only open one) and again
 *   whenever the app comes back to the foreground without a reader (Apple 1.5, 5.6): initialize, check the phone
 *   supports it, then connect
 *   the local reader at the event's Location in the background. One connection at a time: a tap on the checkout
 *   button during the warm-up waits for it (5.7);
 * - Apple's configuration progress (reader-update progress) shows as `connecting` with `progress` (3.9.1);
 * - Apple's terms: whether they're accepted comes from Apple every time it connects (1.6). Warm-ups never show them;
 *   only an admin's explicit action does (`tosAcceptancePermitted`, 3.5, 3.8);
 * - Apple's «How to Tap» screens (education.ts);
 * - the charge sheet processes the `card_present` PaymentIntent the API created (Apple's screen, then the bank), and
 *   hears when the card was read, from the SDK's payment status going from waiting for input to processing (5.8).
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
/** Apple 1.1: an iPhone older than the XS (or an iPad) never offers it. Unknown models are left to Stripe's check. */
const DEVICE_TOO_OLD = Platform.OS === 'ios' && iphoneCanTapToPay(Device.modelId) === false;
const IOS_VERSION = Platform.OS === 'ios' ? Platform.Version : undefined;

/**
 * Staging filming builds only (`EXPO_PUBLIC_TAP_TO_PAY_TEST_UPDATE=1`, never set for production): Stripe's sandbox tool
 * that runs a simulated required reader update during every connection (docs.stripe.com/terminal/references/testing
 * › Test reader update; iOS and test mode only, and it mustn't reach a live-mode connection). It drives the same
 * update callbacks as Apple's real configuration, so the configuration progress (Apple 3.9.1) can be filmed for the
 * review: on the filming iPhone the real configuration took two seconds during sign-in, before any screen showed it.
 */
const TEST_READER_UPDATE: TestReaderUpdate | undefined =
  Platform.OS === 'ios' && process.env.EXPO_PUBLIC_TAP_TO_PAY_TEST_UPDATE === '1'
    ? { type: 'required', components: [UpdateComponent.FIRMWARE, UpdateComponent.CONFIG] }
    : undefined;

/** What the SDK's error metadata may carry (a boundary: read through Zod). */
const ErrorMetadata = z.object({ tapToPayReaderErrorName: z.string().optional() }).catch({});
const CardDetails = z.object({ brand: z.string().optional(), last4: z.string().optional() });

/** The card a PaymentIntent was paid (or tried) with, as far as the SDK says. */
function cardOf(intent: PaymentIntent.Type | undefined): TapCard | undefined {
  const parsed = CardDetails.safeParse(
    intent?.latestCharge?.paymentMethodDetails?.cardPresentDetails ?? intent?.paymentMethod?.cardPresentDetails,
  );
  if (!parsed.success) return undefined;
  const { brand, last4 } = parsed.data;
  if (brand === undefined && last4 === undefined) return undefined;
  return { ...(brand === undefined ? {} : { brand }), ...(last4 === undefined ? {} : { last4 }) };
}

function tapError(error: StripeError): TapError {
  const metadata = ErrorMetadata.parse(error.metadata);
  // The SDK's English goes to the log only: the screen shows tap-errors.ts' words for its code.
  logFailure(
    'Tap to Pay',
    `${error.code} (${error.nativeErrorCode}${metadata.tapToPayReaderErrorName === undefined ? '' : `, ${metadata.tapToPayReaderErrorName}`}): ${error.message}`,
  );
  return new TapError(
    error.code,
    describeTapError(error.code, {
      nativeCode: error.nativeErrorCode,
      readerErrorName: metadata.tapToPayReaderErrorName,
      iosVersion: IOS_VERSION,
    }),
    cardOf(error.paymentIntent),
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
  // Read by callbacks and by a payment already under way, so they're refs rather than state.
  const initializedRef = useRef(false);
  const connectedRef = useRef(false);
  const inFlightRef = useRef<Promise<boolean> | undefined>(undefined);
  /** The SDK reconnecting by itself (autoReconnectOnUnexpectedDisconnect, e.g. after a phone call): wait for it. */
  const reconnectRef = useRef<{ promise: Promise<boolean>; settle: (ok: boolean) => void } | undefined>(undefined);
  const acceptedNowRef = useRef(false);
  /** Card intents prepared ahead and retrieved already, by client secret (`hold`), for the press (Apple 5.6). */
  const heldRef = useRef(new Map<string, PaymentIntent.Type>());
  /** The payment being collected: who to tell when the card is read. */
  const collectingRef = useRef<{ hooks: TapCollectHooks | undefined; sawInput: boolean; read: boolean } | undefined>(
    undefined,
  );

  const sdk = useStripeTerminal({
    onDidStartReaderReconnect: () => {
      connectedRef.current = false;
      setStatus({ kind: 'connecting' });
      if (reconnectRef.current === undefined) {
        let settle: (ok: boolean) => void = () => undefined;
        const promise = new Promise<boolean>((resolve) => {
          settle = resolve;
        });
        reconnectRef.current = { promise, settle };
      }
    },
    onDidSucceedReaderReconnect: () => {
      connectedRef.current = true;
      setStatus({ kind: 'ready' });
      reconnectRef.current?.settle(true);
      reconnectRef.current = undefined;
    },
    onDidFailReaderReconnect: () => {
      connectedRef.current = false;
      setStatus({ kind: 'idle' });
      reconnectRef.current?.settle(false);
      reconnectRef.current = undefined;
    },
    onDidDisconnect: () => {
      connectedRef.current = false;
      setStatus((current) => (current.kind === 'ready' ? { kind: 'idle' } : current));
    },
    // Apple configuring the phone for Tap to Pay (Apple 3.9.1): the first time, and again whenever Apple asks.
    onDidStartInstallingUpdate: () => {
      setStatus({ kind: 'connecting', progress: 0 });
    },
    onDidReportReaderSoftwareUpdateProgress: (progress) => {
      setStatus({ kind: 'connecting', progress });
    },
    onDidFinishInstallingUpdate: (_update, error) => {
      if (inFlightRef.current !== undefined) {
        setStatus({ kind: 'connecting', progress: 1 });
        return;
      }
      // Configured outside a connection (the SDK preparing it again in the foreground).
      setStatus(connectedRef.current && error === undefined ? { kind: 'ready' } : { kind: 'idle' });
    },
    onDidAcceptTermsOfService: () => {
      acceptedNowRef.current = true;
    },
    // Apple's screen waits for the card, then the card is read and the payment goes to the bank (Apple 5.8).
    onDidChangePaymentStatus: (paymentStatus) => {
      const payment = collectingRef.current;
      if (payment === undefined) return;
      if (paymentStatus === 'waitingForInput') payment.sawInput = true;
      if (paymentStatus === 'processing' && payment.sawInput && !payment.read) {
        payment.read = true;
        payment.hooks?.onRead?.();
      }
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
          : DEVICE_TOO_OLD
            ? { kind: 'unsupported', info: describeTapError('TAP_TO_PAY_UNSUPPORTED_DEVICE') }
            : undefined;

  // A function, so the check reads what the SDK's callback set meanwhile.
  const termsAcceptedNow = (): boolean => acceptedNowRef.current;

  /** One attempt to connect. Resolves to whether Apple's terms were accepted during it. */
  const connectOnce = async (allowTerms: boolean): Promise<boolean> => {
    if (locationId === undefined) {
      throw new TapError('NOT_CONNECTED_TO_READER', describeTapError('NOT_CONNECTED_TO_READER'));
    }
    const termsBefore = status.kind === 'needsTerms';
    acceptedNowRef.current = false;
    setStatus({ kind: 'connecting' });
    try {
      if (!initializedRef.current) {
        const init = await sdk.initialize();
        if (init.error !== undefined) throw tapError(init.error);
        initializedRef.current = true;
        if (init.reader !== undefined) {
          connectedRef.current = true;
          setStatus({ kind: 'ready' });
          return false;
        }
      }
      if (Platform.OS === 'android') {
        const permissions = await requestNeededAndroidPermissions({
          accessFineLocation: {
            title: TAP_TO_PAY_NAME,
            message: s.tap.locationNeeded,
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
      // The SDK's iOS easyConnect reads `testReaderUpdate` like connectReader does, though its TypeScript type omits it.
      const params: EasyConnectTapToPayParams & { readonly testReaderUpdate?: TestReaderUpdate } = {
        discoveryMethod: 'tapToPay',
        locationId,
        simulated: SIMULATED,
        merchantDisplayName: MERCHANT_NAME,
        tosAcceptancePermitted: allowTerms,
        autoReconnectOnUnexpectedDisconnect: true,
        ...(TEST_READER_UPDATE === undefined ? {} : { testReaderUpdate: TEST_READER_UPDATE }),
      };
      const result = await sdk.easyConnect(params);
      // The SDK reconnected by itself meanwhile (1 Dec, a phone call during a sale): that's connected, not a failure.
      if (result.error !== undefined && result.error.code !== 'ALREADY_CONNECTED_TO_READER') {
        throw tapError(result.error);
      }
      connectedRef.current = true;
      setStatus({ kind: 'ready' });
      return termsAcceptedNow() || (allowTerms && termsBefore);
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

  /**
   * Connects, or waits for the connection already under way (a warm-up, a reconnect after the foreground). When that
   * one stopped at Apple's terms and this call may show them, it tries again showing them.
   */
  const connect = async (allowTerms: boolean): Promise<boolean> => {
    const reconnecting = reconnectRef.current;
    if (reconnecting !== undefined && (await reconnecting.promise)) return false;
    const running = inFlightRef.current;
    if (running !== undefined) {
      try {
        return await running;
      } catch (error) {
        if (!(allowTerms && error instanceof TapError && error.info.kind === 'terms')) throw error;
      }
    }
    const attempt = connectOnce(allowTerms);
    inFlightRef.current = attempt;
    try {
      return await attempt;
    } finally {
      if (inFlightRef.current === attempt) inFlightRef.current = undefined;
    }
  };

  const usable = gate === undefined && info !== undefined;

  // Warm up when the event opens, and again when the app comes back to the foreground without a reader (Apple 1.5).
  // Warm-ups never show Apple's terms: those wait for an admin's tap.
  useEffect(() => {
    if (!usable) return undefined;
    // Off the effect's own tick: connecting updates the status.
    const warmUp = status.kind === 'idle' ? setTimeout(() => void connect(false).catch(() => undefined), 0) : undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !connectedRef.current && status.kind !== 'unsupported') {
        void connect(false).catch(() => undefined);
      }
    });
    return () => {
      if (warmUp !== undefined) clearTimeout(warmUp);
      subscription.remove();
    };
  });

  /**
   * Whether the SDK itself says a reader is connected. Our `connectedRef` can be stale: the SDK has dropped the reader
   * without a disconnect callback (1 Dec, an iPhone on iOS 18.6.2), and a charge then spent 7.5 s reconnecting before
   * Apple's screen.
   */
  const sdkConnected = async (): Promise<boolean> => {
    try {
      return (await sdk.getConnectionStatus()) === 'connected';
    } catch {
      return connectedRef.current;
    }
  };

  /** The SDK's own copy of an intent the API made, which `processPaymentIntent` needs. */
  const retrieve = async (clientSecret: string): Promise<PaymentIntent.Type> => {
    const retrieved = await sdk.retrievePaymentIntent(clientSecret);
    if (retrieved.error !== undefined) throw tapError(retrieved.error);
    return retrieved.paymentIntent;
  };

  /** Apple's screen for this intent (the card or the phone, and the PIN when the bank asks for it), then the bank. */
  const processIntent = async (intent: PaymentIntent.Type, hooks: TapCollectHooks | undefined): Promise<TapCard> => {
    collectingRef.current = { hooks, sawInput: false, read: false };
    // A card is being read and charged: no update reloads the app until the bank answers.
    const release = holdUpdates();
    try {
      const processed = await sdk.processPaymentIntent({ paymentIntent: intent });
      if (processed.error !== undefined) throw tapError(processed.error);
      const card = cardOf(processed.paymentIntent) ?? {};
      const state = processed.paymentIntent.status;
      if (state !== 'succeeded' && state !== 'requiresCapture' && state !== 'processing') {
        throw new TapError('DECLINED_BY_READER', describeTapError('DECLINED_BY_READER'), card);
      }
      return card;
    } finally {
      collectingRef.current = undefined;
      release();
    }
  };

  /**
   * Runs `attempt` with the reader connected, as the SDK itself says. The SDK can lose the reader with no disconnect
   * callback while the app still shows it ready (an iPhone on iOS 18.6.2, 1 Dec): then it connects again and tries
   * once more, before the member sees an error.
   */
  const withReader = async <T,>(attempt: () => Promise<T>): Promise<T> => {
    if (!connectedRef.current || !(await sdkConnected())) {
      connectedRef.current = false;
      await connect(admin);
    }
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof TapError && error.code === 'NOT_CONNECTED_TO_READER')) throw error;
      connectedRef.current = false;
      await connect(admin);
      return attempt();
    }
  };

  /** Connected as the SDK itself says, or connecting now without Apple's terms (a warm-up isn't the member asking, 3.8). */
  const warm = async (): Promise<void> => {
    if (gate !== undefined || inFlightRef.current !== undefined) return;
    if (await sdkConnected()) {
      connectedRef.current = true;
      return;
    }
    connectedRef.current = false;
    await connect(false).catch(() => undefined);
  };

  // Apple configuring the phone for Tap to Pay (3.9.1) can take minutes; a reload would start it over.
  useHoldUpdates(status.kind === 'connecting' && status.progress !== undefined);

  const shown: TapStatus = gate ?? (info === undefined ? { kind: 'idle' } : status);
  const value: TapToPay = {
    // Whether this member may accept Apple's terms is who they are now, not who they were when it last connected.
    status: shown.kind === 'needsTerms' ? { ...shown, canAccept: admin } : shown,
    prepare: async () => {
      if (gate !== undefined) throw new TapError('UNSUPPORTED_OPERATION', describeTapError('UNSUPPORTED_OPERATION'));
      if (connectedRef.current && (await sdkConnected())) return false;
      connectedRef.current = false;
      return connect(admin);
    },
    collect: (clientSecret, hooks) => withReader(async () => processIntent(await retrieve(clientSecret), hooks)),
    hold: async (clientSecret) => {
      if (gate !== undefined) throw new TapError('UNSUPPORTED_OPERATION', describeTapError('UNSUPPORTED_OPERATION'));
      if (heldRef.current.has(clientSecret)) return;
      heldRef.current.set(clientSecret, await retrieve(clientSecret));
    },
    collectHeld: (clientSecret, hooks) => {
      const held = heldRef.current.get(clientSecret);
      heldRef.current.delete(clientSecret);
      // Not held any more (the provider started over): fetched first, as `collect` does.
      return withReader(async () => processIntent(held ?? (await retrieve(clientSecret)), hooks));
    },
    release: (clientSecret) => {
      heldRef.current.delete(clientSecret);
    },
    cancel: async () => {
      await sdk.cancelProcessPaymentIntent().catch(() => undefined);
    },
    acceptTerms: () => connect(true),
    showEducation: async () => {
      try {
        return await showAppleEducation();
      } finally {
        // Apple's «How to Tap» can leave the SDK without its reader and no disconnect callback (2 Dec: the next press
        // spent ~5 s reconnecting before Apple's screen, 5.6). Check and reconnect now, while the member is still on
        // the way to a sale.
        void warm();
      }
    },
    warm,
  };

  return <TapToPayContext value={value}>{children}</TapToPayContext>;
}
