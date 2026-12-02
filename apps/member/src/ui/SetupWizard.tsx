import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInRight, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { light } from '@comandes/theme';

import { springs } from '@/motion';
import { useTheme } from '@/theme';

import { Button } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Sticker } from './Sticker.tsx';
import { Text } from './Text.tsx';

/** The row above every step: the dots and, where leaving is allowed, the close button. */
export const WIZARD_TOP_ROW = 52;
/** The button: `lg`, full width less the margins, never wider than this. */
export const WIZARD_BUTTON = { height: 64, margin: 20, maxWidth: 520 } as const;

export interface WizardFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface WizardAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly hint?: string;
}

export interface WizardStep {
  /** Changes from step to step: the new one slides in. */
  readonly key: string;
  /** A sticker (an imported SVG), on a soft blob above the title. */
  readonly art?: number;
  readonly title?: string;
  readonly body?: string;
  /** Under the text: a progress bar, a note. */
  readonly extra?: ReactNode;
  /** Instead of the art and the text, a picture filling the stage from its top, under the button (Apple's Hero). */
  readonly backdrop?: ReactNode;
  /** A white ground in either theme, for a backdrop that is white itself. */
  readonly white?: boolean;
  /** The one button. Its label is the step's own («Continuar», «Anar a cobrar»…). */
  readonly action: WizardAction;
  /**
   * The ✕, where people may leave. Left out on a permission pre-alert: Apple's HIG wants its one button to open the
   * system's question, with no way around it.
   */
  readonly close?: { readonly label: string; readonly onPress: () => void };
}

/** The space under the top row, inside the safe area: where a backdrop and the button are laid out. */
export function useWizardStage(): { readonly width: number; readonly height: number } {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return {
    width: window.width - insets.left - insets.right,
    height: window.height - insets.top - insets.bottom - WIZARD_TOP_ROW,
  };
}

/** The button at the foot of the stage, for a wizard with nothing to line it up with. */
export function footButton(stage: { readonly width: number; readonly height: number }): WizardFrame {
  const width = Math.min(stage.width - 2 * WIZARD_BUTTON.margin, WIZARD_BUTTON.maxWidth);
  return {
    left: (stage.width - width) / 2,
    top: stage.height - WIZARD_BUTTON.margin - WIZARD_BUTTON.height,
    width,
    height: WIZARD_BUTTON.height,
  };
}

const stepIn = FadeInRight.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(springs.snappy.dampingRatio)
  .reduceMotion(ReduceMotion.System);
const stepOut = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * A full-screen setup in steps, all laid out alike (the Tap to Pay setup: TapToPayIntro.tsx): the dots and an
 * optional ✕ on top; a sticker, a title and a short text; and one full-width button with the step's own label, always
 * in the same place (`button`, so a first step with a picture of its own can line the button up with it). The steps
 * slide in with a quick spring, or fade with reduced motion. The caller keeps which step it is and what each does.
 */
export function SetupWizard({
  step,
  index,
  count,
  progressLabel,
  button,
  footer,
}: {
  readonly step: WizardStep;
  /** Which dot is on, from 0, of `count`. */
  readonly index: number;
  readonly count: number;
  /** For screen readers: «Pas 2 de 4». */
  readonly progressLabel: string;
  /** Where the button sits, in the stage (useWizardStage). */
  readonly button: WizardFrame;
  /** Over everything, such as a layered toast host. */
  readonly footer?: ReactNode;
}): ReactNode {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const ground = step.white === true ? light.colors : colors;
  const artSize = Math.max(96, Math.min(200, button.top - 230));
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: step.white === true ? light.colors.surface : colors.bg,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      {step.white === true ? <StatusBar style="dark" /> : null}
      <View style={{ height: WIZARD_TOP_ROW, alignItems: 'center', justifyContent: 'center' }}>
        {count > 1 ? (
          <View
            accessible
            accessibilityLabel={progressLabel}
            style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}
          >
            {Array.from({ length: count }, (_, at) => (
              <View
                key={at}
                style={{
                  width: at === index ? 20 : 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: at === index ? ground.primary : ground.line,
                }}
              />
            ))}
          </View>
        ) : null}
        {step.close === undefined ? null : (
          <IconButton
            glyph="close"
            accessibilityLabel={step.close.label}
            onPress={step.close.onPress}
            disabled={step.action.loading === true}
            style={{ position: 'absolute', right: 12, top: (WIZARD_TOP_ROW - 44) / 2 }}
          />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Animated.View key={step.key} entering={stepIn} exiting={stepOut} style={StyleSheet.absoluteFill}>
          {step.backdrop ?? (
            <ScrollView
              style={{ position: 'absolute', left: 0, right: 0, top: 0, height: Math.max(0, button.top - 16) }}
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: 'flex-end',
                gap: 12,
                paddingHorizontal: 24,
                paddingTop: 8,
                width: '100%',
                maxWidth: 560,
                alignSelf: 'center',
              }}
            >
              <WizardStepContent step={step} artSize={artSize} />
            </ScrollView>
          )}
        </Animated.View>
        <Button
          label={step.action.label}
          variant="primary"
          size="lg"
          {...(step.action.loading === undefined ? {} : { loading: step.action.loading })}
          {...(step.action.disabled === undefined ? {} : { disabled: step.action.disabled })}
          {...(step.action.hint === undefined ? {} : { accessibilityHint: step.action.hint })}
          onPress={step.action.onPress}
          style={{
            position: 'absolute',
            left: button.left,
            top: button.top + (button.height - WIZARD_BUTTON.height) / 2,
            width: button.width,
          }}
        />
      </View>
      {footer}
    </View>
  );
}

/**
 * A step's sticker on its soft blob, its title, its text and what goes under them, laid out as the wizard does. Also
 * for one of its steps shown somewhere else: the Tap to Pay location pre-alert in the charge sheet, when the setup
 * that asks for it was skipped.
 */
export function WizardStepContent({
  step,
  artSize,
}: {
  readonly step: Pick<WizardStep, 'art' | 'title' | 'body' | 'extra'>;
  readonly artSize: number;
}): ReactNode {
  const { colors } = useTheme();
  return (
    <>
      {step.art === undefined ? null : (
        <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', minHeight: artSize + 16 }}>
          <View
            style={{
              position: 'absolute',
              width: artSize * 1.2,
              height: artSize * 1.2,
              borderTopLeftRadius: artSize * 0.58,
              borderTopRightRadius: artSize * 0.64,
              borderBottomRightRadius: artSize * 0.6,
              borderBottomLeftRadius: artSize * 0.55,
              backgroundColor: colors.primarySoft,
            }}
          />
          <Sticker source={step.art} size={artSize} />
        </View>
      )}
      {step.title === undefined ? null : (
        <Text variant="title" accessibilityRole="header">
          {step.title}
        </Text>
      )}
      {step.body === undefined ? null : (
        <Text variant="lead" tone="secondary">
          {step.body}
        </Text>
      )}
      {step.extra}
    </>
  );
}
