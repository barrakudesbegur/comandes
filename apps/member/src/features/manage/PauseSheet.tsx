import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Button, Chip, Sheet, Text, TextField } from '@/ui';

import { MAX_PAUSE_MESSAGE_LENGTH, PAUSE_REASONS, reasonOf } from './pause.ts';
import { m } from './strings.ts';

/**
 * «Comandes de clients» going off: what customers read meanwhile. Two reasons fill in the text, and the manager can
 * change it («Obrim a les 17:00»).
 */
export function PauseSheet({
  open,
  text,
  onChangeText,
  onPause,
  onClose,
}: {
  readonly open: boolean;
  readonly text: string;
  readonly onChangeText: (text: string) => void;
  readonly onPause: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const reason = reasonOf(text, m.hub.pauseTexts);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={m.hub.pauseAsk}
      footer={<Button label={m.hub.pauseYes} variant="primary" onPress={onPause} />}
    >
      <Text variant="sub" size={14}>
        {m.hub.pauseDetail}
      </Text>
      <View
        role="radiogroup"
        accessibilityLabel={m.hub.pauseWhy}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      >
        {PAUSE_REASONS.map((option) => (
          <Chip
            key={option}
            label={m.hub.pauseReasons[option]}
            role="radio"
            variant="soft"
            selected={reason === option}
            onPress={() => {
              onChangeText(m.hub.pauseTexts[option]);
            }}
          />
        ))}
      </View>
      <TextField
        label={m.hub.pauseMessage}
        value={text}
        onChangeText={onChangeText}
        maxLength={MAX_PAUSE_MESSAGE_LENGTH}
        multiline
      />
    </Sheet>
  );
}
