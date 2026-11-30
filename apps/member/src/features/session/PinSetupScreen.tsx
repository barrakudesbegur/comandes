import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { skipPin, useMe } from '@/auth/session';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { Button, Card, PinPad, Screen, Text, toast } from '@/ui';

import { useSetPin } from './mutations.ts';

/**
 * The first-time PIN (screens.md › Getting in): four digits, typed twice. A manager needs one to approve things on
 * the bar's tablet; anyone else can skip it («Ara no») and set it later in Jo.
 */
export function PinSetupScreen(): ReactNode {
  const { me } = useMe();
  const pinSaver = useSetPin();
  const [first, setFirst] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  const done = (): void => {
    router.replace({ pathname: '/events' });
  };

  const onComplete = (pin: string): void => {
    if (first === undefined) {
      setFirst(pin);
      setError(undefined);
      return;
    }
    if (pin !== first) {
      setFirst(undefined);
      setError(t.pin.mismatch);
      return;
    }
    void pinSaver.save(pin).then((result) => {
      if (result === 'saved') {
        haptics.success();
        toast.show({ message: t.pin.saved });
        done();
      } else {
        setFirst(undefined);
      }
    });
  };

  return (
    <Screen
      title={first === undefined ? t.pin.setupTitle : t.pin.repeat}
      {...(me === undefined ? {} : { eyebrow: me.member.name })}
    >
      <Card padding={20} style={{ gap: 16, alignItems: 'center' }}>
        <Text variant="body" size={16} tone="secondary" align="center">
          {t.pin.setupDetail}
        </Text>
        <PinPad onComplete={onComplete} error={error} busy={pinSaver.busy} />
      </Card>
      <View style={{ gap: 8 }}>
        <Button
          label={t.common.skip}
          variant="soft"
          onPress={() => {
            if (me !== undefined) skipPin(me.member.id);
            done();
          }}
        />
        <Text variant="sub" align="center">
          {t.pin.skipHint}
        </Text>
      </View>
    </Screen>
  );
}
