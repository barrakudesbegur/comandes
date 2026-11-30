import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { cents, formatEur, MAX_CUSTOM_AMOUNT_CENTS, type Cents } from '@comandes/domain';

import { newIdempotencyKey } from '@/api';
import { Button, Card, Keypad, Sheet, Text, TextField, useMoneyEntry } from '@/ui';

import { customLine, type CustomCartLine } from '../cart/cart.ts';
import { s } from '../strings.ts';

/** The contract's limit on a custom amount's description. */
const MAX_DESCRIPTION = 80;

export interface CustomAmountSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAdd: (line: CustomCartLine) => void;
}

/**
 * «Import lliure» (screens.md › Nova; Main mockup › CUSTOM AMOUNT): any amount on the keypad, with what it's for. It
 * becomes a line of its own, at the event's default VAT rate, with no stock.
 */
export function CustomAmountSheet({ open, onClose, onAdd }: CustomAmountSheetProps): ReactNode {
  const amount = useMoneyEntry();
  const [description, setDescription] = useState('');
  const problem = check(amount.cents, description);
  const close = (): void => {
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={close}
      title={s.custom.title}
      footer={
        <View style={{ gap: 6 }}>
          {problem === undefined || (amount.text === '' && description === '') ? null : (
            <Text variant="sub" tone="bad" align="center" accessibilityLiveRegion="polite">
              {problem}
            </Text>
          )}
          <Button
            label={s.custom.add}
            variant="primary"
            haptic="impact"
            disabled={problem !== undefined}
            onPress={() => {
              if (problem !== undefined) return;
              onAdd(customLine(newIdempotencyKey(), description, amount.cents));
              amount.clear();
              setDescription('');
            }}
          />
        </View>
      }
    >
      <Card padding={14} style={{ paddingHorizontal: 18, gap: 2 }}>
        <Text variant="label">{s.custom.amount}</Text>
        <Text variant="amount" size={48} accessibilityLiveRegion="polite">
          {formatEur(amount.cents)}
        </Text>
      </Card>
      <TextField
        label={s.custom.description}
        placeholder={s.custom.descriptionPlaceholder}
        value={description}
        onChangeText={setDescription}
        maxLength={MAX_DESCRIPTION}
        returnKeyType="done"
      />
      <Keypad onKey={amount.press} />
    </Sheet>
  );
}

function check(amountCents: Cents, description: string): string | undefined {
  if (amountCents <= 0) return s.custom.needsAmount;
  if (amountCents > MAX_CUSTOM_AMOUNT_CENTS) return s.custom.tooMuch(cents(MAX_CUSTOM_AMOUNT_CENTS));
  if (description.trim() === '') return s.custom.needsDescription;
  return undefined;
}
