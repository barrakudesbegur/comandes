import { useSyncExternalStore, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion, ZoomIn } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';

import { Button } from './Button.tsx';
import { Text } from './Text.tsx';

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

/** A confirm dialog: a centred card on the scrim with a title, a line of text and two buttons. */
export function Dialog({
  open,
  title,
  message,
  confirmLabel = t.common.confirm,
  cancelLabel = t.common.cancel,
  tone = 'primary',
  onConfirm,
  onCancel,
  children,
}: DialogProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  if (!open) return null;
  const scrim = theme.name === 'dark' ? withAlpha(colors.bg, 0.74) : withAlpha(colors.text, 0.42);
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onCancel}>
      <Animated.View
        entering={FadeIn.duration(150).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: scrim, alignItems: 'center', justifyContent: 'center', padding: 24 },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
          onPress={onCancel}
        />
        <Animated.View
          entering={enter}
          role="alertdialog"
          aria-modal
          accessibilityLabel={title}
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

/** Mount once in the root layout. */
export function DialogHost(): ReactNode {
  const current = useSyncExternalStore(subscribe, read, read);
  if (current === null) return null;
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
