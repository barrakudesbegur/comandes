import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, MAX_PRICE_LABEL_LENGTH, type Cents } from '@comandes/domain';

import { useBump } from '@/motion';
import { Button, Card, Chip, Keypad, nextMoneyEntry, moneyEntryCents, Sheet, Text, TextField } from '@/ui';

import { m } from '../strings.ts';
import { PRICE_STEPS, stepPrice } from './model.ts';

export interface PriceEdit {
  /** «Cervesa», «Refresc · Nestea», «Red Bull». */
  readonly what: string;
  readonly from: Cents;
  /** An option's price change (shown with a sign, may be negative) rather than a variant's price. */
  readonly delta: boolean;
  /** The price came from quina's cloud: changing it is an override. */
  readonly override: boolean;
  /**
   * A variant's price: the entry's price label goes with it (ADR 0013), shown here to change or clear. Left out for an
   * option's price change, which has no label of its own.
   */
  readonly label?: { readonly current: string | undefined };
}

/** What the editor gives back: the price, and the label when it changed (`null` clears it). */
export interface PriceResult {
  readonly to: Cents;
  readonly label?: string | null;
}

/** The label as typed, trimmed: empty is no label. */
export function typedLabel(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * The price editor (ManagerMenu.dc.html › PRICE EDITOR): the price now, the new one big, ±0,10 and ±0,50, or typed.
 * «Escriu-lo» is a step of its own (the keypad): back, Android's back and Esc return to the steps.
 */
export function PriceSheet({
  edit,
  onClose,
  onContinue,
}: {
  readonly edit: PriceEdit | undefined;
  readonly onClose: () => void;
  readonly onContinue: (result: PriceResult) => void;
}): ReactNode {
  const editKey = edit === undefined ? undefined : `${edit.what}-${String(edit.from)}`;
  // The new price and what's typed, kept here so they outlast a step (the sheet's steps remount their content), for
  // this edit only: a new edit starts over from its price, on the steps.
  const [draft, setDraft] = useState<PriceDraft | undefined>(undefined);
  const current = draft !== undefined && draft.key === editKey ? draft : undefined;
  const typing = current?.typing;
  return (
    <Sheet
      open={edit !== undefined}
      onClose={onClose}
      title={edit === undefined ? '' : edit.delta ? m.menu.deltaTitle(edit.what) : m.menu.priceTitle(edit.what)}
      step={{ key: typing === undefined ? 'steps' : 'typing', depth: typing === undefined ? 0 : 1 }}
      onBack={
        typing === undefined
          ? undefined
          : () => {
              if (current !== undefined) {
                setDraft({
                  key: current.key,
                  to: current.to,
                  ...(current.label === undefined ? {} : { label: current.label }),
                });
              }
            }
      }
    >
      {edit === undefined || editKey === undefined ? null : (
        <PriceForm
          key={editKey}
          edit={edit}
          to={current?.to ?? edit.from}
          typing={typing}
          label={current?.label ?? edit.label?.current ?? ''}
          onTo={(to) => {
            setDraft({ key: editKey, to, ...(current?.label === undefined ? {} : { label: current.label }) });
          }}
          onType={(text) => {
            setDraft({
              key: editKey,
              to: current?.to ?? edit.from,
              typing: text,
              ...(current?.label === undefined ? {} : { label: current.label }),
            });
          }}
          onLabel={(text) => {
            setDraft({ key: editKey, to: current?.to ?? edit.from, label: text });
          }}
          onContinue={onContinue}
        />
      )}
    </Sheet>
  );
}

interface PriceDraft {
  readonly key: string;
  readonly to: Cents;
  /** What's typed on the keypad: «Escriu-lo» is open. */
  readonly typing?: string;
  /** The price label as typed, once touched. */
  readonly label?: string;
}

function signed(amount: Cents, delta: boolean): string {
  return delta && amount >= 0 ? `+${formatEur(amount)}` : formatEur(amount);
}

function PriceForm({
  edit,
  to,
  typing,
  label,
  onTo,
  onType,
  onLabel,
  onContinue,
}: {
  readonly edit: PriceEdit;
  readonly to: Cents;
  /** What's typed on the keypad; undefined on the steps. */
  readonly typing: string | undefined;
  /** The price label as typed. */
  readonly label: string;
  readonly onTo: (to: Cents) => void;
  readonly onType: (text: string) => void;
  readonly onLabel: (text: string) => void;
  readonly onContinue: (result: PriceResult) => void;
}): ReactNode {
  const bump = useBump(to, 0.08);
  const value = typing === undefined ? to : moneyEntryCents(typing);
  const nextLabel = typedLabel(label);
  const labelChanged = edit.label !== undefined && nextLabel !== edit.label.current;
  return (
    <View style={{ gap: 14 }}>
      <Text variant="bodyStrong" tone="secondary">
        {edit.override ? m.menu.nowQuina(signed(edit.from, edit.delta)) : m.menu.now(signed(edit.from, edit.delta))}
      </Text>
      <Card variant="well" padding={14} style={{ alignItems: 'center', gap: 2 }}>
        <Text variant="label" tone="secondary">
          {edit.delta ? m.menu.newDelta : m.menu.newPrice}
        </Text>
        <Animated.View style={bump}>
          <Text variant="amount" size={56} accessibilityLiveRegion="polite">
            {signed(value, edit.delta)}
          </Text>
        </Animated.View>
      </Card>
      {typing === undefined ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {PRICE_STEPS.map((step) => (
            <Chip
              key={step}
              variant="soft"
              size="lg"
              label={m.menu.step(step)}
              accessibilityLabel={m.menu.stepAria(step)}
              onPress={() => {
                onTo(stepPrice(to, step, edit.delta));
              }}
              style={{ flex: 1 }}
            />
          ))}
        </View>
      ) : (
        <Keypad
          onKey={(key) => {
            onType(nextMoneyEntry(typing, key));
          }}
        />
      )}
      {typing === undefined && edit.label !== undefined ? (
        <View style={{ gap: 6 }}>
          <TextField
            label={m.menu.priceLabel}
            hint={m.menu.priceLabelHint}
            value={label}
            maxLength={MAX_PRICE_LABEL_LENGTH}
            autoCapitalize="sentences"
            returnKeyType="done"
            onChangeText={onLabel}
          />
          {nextLabel === undefined ? null : (
            <Button
              label={m.menu.priceLabelClear}
              variant="plain"
              size="sm"
              icon="close"
              onPress={() => {
                onLabel('');
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          )}
        </View>
      ) : null}
      {typing === undefined ? (
        <Button
          label={m.menu.typeIt}
          variant="plain"
          size="sm"
          icon="edit"
          onPress={() => {
            onType('');
          }}
        />
      ) : null}
      <Button
        label={m.menu.continue}
        variant="primary"
        disabled={value === edit.from && !labelChanged}
        onPress={() => {
          onContinue({ to: cents(value), ...(labelChanged ? { label: nextLabel ?? null } : {}) });
        }}
      />
    </View>
  );
}
