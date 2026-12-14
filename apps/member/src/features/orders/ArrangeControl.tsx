import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { Button, Chip, IconButton, Sheet, Text } from '@/ui';

import { setArrangement, useArrangement } from './arrange-store.ts';
import {
  DEFAULT_ARRANGEMENT,
  GROUP_KEYS,
  isDefaultArrangement,
  SORT_KEYS,
  type Arrangement,
  type GroupKey,
  type SortKey,
} from './arrange.ts';
import { s } from './strings.ts';

/**
 * «Ordena i agrupa» (docs/plan-order-finder.md): one control at the start of the filter row, so sorting and grouping
 * never add chips of their own. At the default it's a quiet ⇅; once something else is chosen it says what, «⇅ Per
 * taula · Espera més», so the list's order is never a surprise. Its sheet applies each choice at once, and «Com abans»
 * puts the default back. The choice is kept on this device.
 */
export function useArrangeControl(): {
  readonly arrangement: Arrangement;
  readonly button: ReactNode;
  readonly sheet: ReactNode;
} {
  const arrangement = useArrangement();
  const [open, setOpen] = useState(false);
  const show = (): void => {
    setOpen(true);
  };
  const label = activeLabel(arrangement);
  const button =
    label === undefined ? (
      <IconButton glyph="sort" variant="plain" accessibilityLabel={s.arrange.button} onPress={show} />
    ) : (
      // Grey and flat, never grape: it arranges the list, it isn't one of the filters beside it.
      <Chip label={label} glyph="sort" variant="soft" accessibilityLabel={s.arrange.active(label)} onPress={show} />
    );
  const sheet = (
    <ArrangeSheet
      open={open}
      arrangement={arrangement}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
  return { arrangement, button, sheet };
}

/** «Per taula · Espera més»: what's chosen besides the default, or nothing at the default. */
function activeLabel(arrangement: Arrangement): string | undefined {
  if (isDefaultArrangement(arrangement)) return undefined;
  return [
    ...(arrangement.group === 'none' ? [] : [s.arrange.groups[arrangement.group]]),
    ...(arrangement.sort === DEFAULT_ARRANGEMENT.sort ? [] : [s.arrange.sorts[arrangement.sort]]),
  ].join(' · ');
}

function ArrangeSheet({
  open,
  arrangement,
  onClose,
}: {
  readonly open: boolean;
  readonly arrangement: Arrangement;
  readonly onClose: () => void;
}): ReactNode {
  const choose = (next: Partial<Arrangement>): void => {
    setArrangement({ ...arrangement, ...next });
  };
  return (
    <Sheet open={open} onClose={onClose} title={s.arrange.button}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        <Choices<SortKey>
          title={s.arrange.sortTitle}
          keys={SORT_KEYS}
          names={s.arrange.sorts}
          value={arrangement.sort}
          onChange={(sort) => {
            choose({ sort });
          }}
          hint={arrangement.sort === 'newest' ? s.arrange.newestHint : undefined}
        />
        <Choices<GroupKey>
          title={s.arrange.groupTitle}
          keys={GROUP_KEYS}
          names={s.arrange.groups}
          value={arrangement.group}
          onChange={(group) => {
            choose({ group });
          }}
          hint={arrangement.group === 'table' ? s.arrange.tableHint : undefined}
        />
        {isDefaultArrangement(arrangement) ? null : (
          <Button
            label={s.arrange.reset}
            variant="soft"
            icon="undo"
            onPress={() => {
              setArrangement(DEFAULT_ARRANGEMENT);
            }}
          />
        )}
      </View>
    </Sheet>
  );
}

/** One of the sheet's choices: a labelled radio group of chips, applied at once. */
function Choices<K extends string>({
  title,
  keys,
  names,
  value,
  onChange,
  hint,
}: {
  readonly title: string;
  readonly keys: readonly K[];
  readonly names: Readonly<Record<K, string>>;
  readonly value: K;
  readonly onChange: (key: K) => void;
  readonly hint: string | undefined;
}): ReactNode {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header">
        {title}
      </Text>
      <View role="radiogroup" accessibilityLabel={title} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {keys.map((key) => (
          <Chip
            key={key}
            role="radio"
            label={names[key]}
            selected={key === value}
            onPress={() => {
              onChange(key);
            }}
          />
        ))}
      </View>
      {hint === undefined ? null : <Text variant="sub">{hint}</Text>}
    </View>
  );
}
