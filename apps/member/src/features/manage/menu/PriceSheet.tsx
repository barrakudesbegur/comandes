import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, type Cents } from '@comandes/domain';

import { useBump } from '@/motion';
import { Button, Card, Chip, Keypad, nextMoneyEntry, moneyEntryCents, Sheet, Text } from '@/ui';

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
}

/** The price editor (ManagerMenu.dc.html › PRICE EDITOR): the price now, the new one big, ±0,10 and ±0,50, or typed. */
export function PriceSheet({
  edit,
  onClose,
  onContinue,
}: {
  readonly edit: PriceEdit | undefined;
  readonly onClose: () => void;
  readonly onContinue: (to: Cents) => void;
}): ReactNode {
  return (
    <Sheet
      open={edit !== undefined}
      onClose={onClose}
      title={edit === undefined ? '' : edit.delta ? m.menu.deltaTitle(edit.what) : m.menu.priceTitle(edit.what)}
    >
      {edit === undefined ? null : (
        <PriceForm key={`${edit.what}-${String(edit.from)}`} edit={edit} onContinue={onContinue} />
      )}
    </Sheet>
  );
}

function signed(amount: Cents, delta: boolean): string {
  return delta && amount >= 0 ? `+${formatEur(amount)}` : formatEur(amount);
}

function PriceForm({
  edit,
  onContinue,
}: {
  readonly edit: PriceEdit;
  readonly onContinue: (to: Cents) => void;
}): ReactNode {
  const [to, setTo] = useState<Cents>(edit.from);
  const [typing, setTyping] = useState<string | undefined>(undefined);
  const bump = useBump(to, 0.08);
  const value = typing === undefined ? to : moneyEntryCents(typing);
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
                setTo(stepPrice(to, step, edit.delta));
              }}
              style={{ flex: 1 }}
            />
          ))}
        </View>
      ) : (
        <Keypad
          onKey={(key) => {
            setTyping((current) => nextMoneyEntry(current ?? '', key));
          }}
        />
      )}
      {typing === undefined ? (
        <Button
          label={m.menu.typeIt}
          variant="plain"
          size="sm"
          icon="edit"
          onPress={() => {
            setTyping('');
          }}
        />
      ) : null}
      <Button
        label={m.menu.continue}
        variant="primary"
        disabled={value === edit.from}
        onPress={() => {
          onContinue(cents(value));
        }}
      />
    </View>
  );
}
