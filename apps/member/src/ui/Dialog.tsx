import { useEffect, useId, useRef, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion, ZoomIn } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { useHoldUpdates } from '@/platform/update-holds';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';

import { useInitialFocusOnWeb } from './a11y-state.ts';
import { Button } from './Button.tsx';
import { Text } from './Text.tsx';
import { ToastHost } from './Toast.tsx';

export interface DialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  /** `danger` for things that can't be undone («Cancel·lar la comanda»). */
  readonly tone?: 'primary' | 'danger';
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly children?: ReactNode;
}

const enter = ZoomIn.springify().duration(springs.snappy.duration).dampingRatio(0.9).reduceMotion(ReduceMotion.System);
/** With reduced motion: no zoom, a short fade. */
const enterReduced = FadeIn.duration(120).reduceMotion(ReduceMotion.Never);

/**
 * A confirm dialog: a centred card on the scrim with a title, a line of text and two buttons. Screen readers start on
 * the title (the web on the first button, the safe one); the scrim, Android's back, Esc and VoiceOver's escape cancel.
 */
export function Dialog({
  open,
  title,
  message,
  confirmLabel = t.common.confirm,
  cancelLabel = t.common.no,
  tone = 'primary',
  onConfirm,
  onCancel,
  children,
}: DialogProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const reduced = useReducedMotion();
  const cardRef = useRef<ComponentRef<typeof Animated.View>>(null);
  useInitialFocusOnWeb(cardRef, open);
  // A question is waiting for an answer: no update reloads the app under it.
  useHoldUpdates(open);
  if (!open) return null;
  const scrim = theme.name === 'dark' ? withAlpha(colors.bg, 0.74) : withAlpha(colors.text, 0.42);
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      onRequestClose={onCancel}
      // The web wraps the content in its own dialog: name it, and the card below isn't a second one there.
      {...(Platform.OS === 'web' ? { 'aria-label': title } : {})}
    >
      <Animated.View
        entering={FadeIn.duration(150).reduceMotion(ReduceMotion.Never)}
        exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: scrim, alignItems: 'center', justifyContent: 'center', padding: 24 },
        ]}
      >
        {/* Tapping the scrim cancels, but it's no control of its own: screen readers and the keyboard use the cancel
            button, so the scrim never takes the first focus. */}
        <View
          style={StyleSheet.absoluteFill}
          accessible={false}
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={onCancel}
        />
        <Animated.View
          ref={cardRef}
          entering={reduced ? enterReduced : enter}
          {...(Platform.OS === 'web'
            ? {}
            : { role: 'alertdialog' as const, 'aria-modal': true, accessibilityLabel: title })}
          onAccessibilityEscape={onCancel}
          style={{
            width: '100%',
            maxWidth: 420,
            padding: 22,
            gap: 16,
            borderRadius: theme.radii.sheet,
            backgroundColor: colors.surface,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          <View style={{ gap: 6 }}>
            <Text variant="heading" size={24} accessibilityRole="header">
              {title}
            </Text>
            {message === undefined ? null : (
              <Text variant="body" size={16} tone="secondary">
                {message}
              </Text>
            )}
          </View>
          {children}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label={cancelLabel} variant="soft" onPress={onCancel} style={{ flex: 1 }} />
            <Button
              label={confirmLabel}
              variant={tone === 'danger' ? 'danger' : 'primary'}
              onPress={onConfirm}
              style={{ flex: 1 }}
            />
          </View>
        </Animated.View>
        <ToastHost layered />
      </Animated.View>
    </Modal>
  );
}

// An imperative confirm, for actions that ask before they go (W9's «Every change asks for confirmation») ------------

interface PendingDialog extends Omit<DialogProps, 'open' | 'onConfirm' | 'onCancel' | 'children'> {
  readonly resolve: (confirmed: boolean) => void;
}

let pending: PendingDialog | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * Asks, and resolves with the answer:
 *
 *     if (await confirm({ title: 'Cancel·lar la comanda?', tone: 'danger', confirmLabel: 'Cancel·lar' })) …
 */
export function confirm(options: Omit<PendingDialog, 'resolve'>): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...options, resolve };
    emit();
  });
}

function settle(confirmed: boolean): void {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(confirmed);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): PendingDialog | null => pending;
const readShown = (): boolean => pending !== null;

/** Whether a `confirm` is up: a Sheet springs back fully open once it's answered, whatever asked it. */
export function useDialogShown(): boolean {
  return useSyncExternalStore(subscribe, readShown, readShown);
}

/*
 * Which host draws the dialog. React Native presents a Modal from the view controller it's mounted under, so on iOS
 * the root's host can't present over an open Sheet (that controller is already presenting the sheet): the dialog
 * never shows and `confirm` never answers, which once left the charge sheet impossible to close. So each Sheet
 * mounts a host of its own, and only the newest host draws; the root's draws when no sheet is open (as ToastHost).
 */
let hosts: readonly string[] = [];
const hostListeners = new Set<() => void>();
const ROOT_HOST = 'root';

function setHosts(next: readonly string[]): void {
  hosts = next;
  for (const listener of hostListeners) listener();
}

function subscribeHosts(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => {
    hostListeners.delete(listener);
  };
}

function readTopHost(): string {
  return hosts.at(-1) ?? ROOT_HOST;
}

function useIsTopDialogHost(layered: boolean): boolean {
  const id = useId();
  useEffect(() => {
    if (!layered) return;
    setHosts([...hosts, id]);
    return () => {
      setHosts(hosts.filter((host) => host !== id));
    };
  }, [layered, id]);
  const top = useSyncExternalStore(subscribeHosts, readTopHost, readTopHost);
  return top === (layered ? id : ROOT_HOST);
}

export interface DialogHostProps {
  /** A Sheet's own host, which draws over the sheet while it's the newest one open. */
  readonly layered?: boolean;
}

/** Mount once in the root layout, and in each Sheet (`layered`). */
export function DialogHost({ layered = false }: DialogHostProps): ReactNode {
  const top = useIsTopDialogHost(layered);
  const current = useSyncExternalStore(subscribe, read, read);
  if (current === null || !top) return null;
  const { resolve: _resolve, ...props } = current;
  return (
    <Dialog
      {...props}
      open
      onConfirm={() => {
        settle(true);
      }}
      onCancel={() => {
        settle(false);
      }}
    />
  );
}
