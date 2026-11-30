import { router } from 'expo-router';
import type { ReactNode } from 'react';

import { t } from '@/strings';
import { Button, EmptyState, Screen } from '@/ui';

export default function NotFound(): ReactNode {
  return (
    <Screen title={t.errors.notFound}>
      <EmptyState title={t.errors.notFound} stickers={['placeholder']} />
      <Button
        label={t.common.back}
        variant="primary"
        onPress={() => {
          router.replace('/');
        }}
      />
    </Screen>
  );
}
