import type { PressableProps } from 'react-native';

import { s } from '../strings.ts';

/** The same sheet by touch or the screen reader's actions menu. */
export function optionsAction(
  open: () => void,
): Pick<PressableProps, 'accessibilityActions' | 'onAccessibilityAction'> & { onLongPress: () => void } {
  return {
    onLongPress: open,
    accessibilityActions: [{ name: 'options', label: s.product.options }],
    onAccessibilityAction: ({ nativeEvent }) => {
      if (nativeEvent.actionName === 'options') open();
    },
  };
}
