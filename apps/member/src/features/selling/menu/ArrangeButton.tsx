import { useState, type ReactNode } from 'react';

import { m } from '@/features/manage/strings';
import { t } from '@/strings';
import { IconButton } from '@/ui';

export function useBoardOrder(allowed: boolean): {
  readonly arranging: boolean;
  readonly button: ReactNode;
  readonly finish: () => void;
} {
  const [editing, setEditing] = useState(false);
  const finish = (): void => {
    setEditing(false);
  };
  if (!allowed) return { arranging: false, button: null, finish };
  return {
    arranging: editing,
    finish,
    button: editing ? (
      <IconButton glyph="close" accessibilityLabel={t.common.close} onPress={finish} />
    ) : (
      <IconButton
        glyph="sort"
        accessibilityLabel={m.menu.arrange}
        onPress={() => {
          setEditing(true);
        }}
      />
    ),
  };
}
