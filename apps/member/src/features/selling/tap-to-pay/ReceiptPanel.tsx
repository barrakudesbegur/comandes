import type { ReactNode } from 'react';
import { Share, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { light } from '@comandes/theme';

import { haptics } from '@/platform/haptics';
import { Button, Card, Text } from '@/ui';
import { toast } from '@/ui/toast-store';

import { s } from '../strings.ts';

/**
 * The customer's receipt (receipt.ts; Apple's review guide, 5.10), approved or not: the system share sheet (iOS's
 * Activity view: Messages, WhatsApp, AirDrop, mail) sends it to the customer's own phone, or the customer scans the
 * QR, which holds the same text. Nothing goes through a service of ours, and nobody else sees it.
 */
export function ReceiptPanel({ text }: { readonly text: string }): ReactNode {
  const share = async (): Promise<void> => {
    try {
      const result = await Share.share({ message: text });
      if (result.action === Share.sharedAction) haptics.success();
    } catch {
      haptics.error();
      toast.error(s.receipt.shareFailed);
    }
  };
  return (
    <View style={{ gap: 14, alignItems: 'center' }}>
      <Text variant="section" align="center" size={22}>
        {s.receipt.title}
      </Text>
      <Button
        label={s.receipt.share}
        icon="external"
        variant="primary"
        size="lg"
        accessibilityHint={s.receipt.shareHint}
        onPress={() => void share()}
        style={{ alignSelf: 'stretch' }}
      />
      <Text variant="sub" align="center">
        {s.receipt.shareHint}
      </Text>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={s.receipt.qrA11y}
        style={{
          width: 236,
          height: 236,
          borderRadius: 26,
          padding: 14,
          alignItems: 'center',
          justifyContent: 'center',
          // A QR stays dark on white in both themes, so any phone can read it.
          backgroundColor: light.colors.surface,
        }}
      >
        <QRCode value={text} size={208} color={light.colors.text} backgroundColor={light.colors.surface} ecl="L" />
      </View>
      <Text variant="sub" align="center">
        {s.receipt.qr}
      </Text>
      <Card padding={16} variant="well" style={{ alignSelf: 'stretch' }}>
        <Text variant="body" selectable>
          {text}
        </Text>
      </Card>
    </View>
  );
}
