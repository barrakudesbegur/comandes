import { getRandomBytes } from 'expo-crypto';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { type TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  createIdFactory,
  MAX_STOCK_ITEM_NAME_LENGTH,
  stockItemTargets,
  type EventId,
  type MemberId,
  type StockItemId,
} from '@comandes/domain';

import { useOptimisticMutation, type MenuEntry, type StockItem } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { Button, Text, TextField, toast } from '@/ui';

import { GuardedSheet, useSheetGuard } from '../guard.tsx';
import { m } from '../strings.ts';
import {
  currentPicks,
  linkableProducts,
  linkedPicks,
  nameFromPicks,
  parseCount,
  samePicks,
  targetsOf,
  type Linkable,
} from './model.ts';
import { createStockItem, setStockLinks } from './mutations.ts';
import { StockPicker } from './StockPicker.tsx';

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/** «Es ven com: Refresc · Nestea, Combinat · Nestea». */
function usedByLine(picks: readonly Linkable[]): string {
  return `${m.stock.usedBy}: ${picks.map((pick) => pick.what).join(', ')}`;
}

/**
 * «Afegir»: first what to count, picked from the menu («Què vols comptar?»), then its name, taken from the pick and
 * free to change, and how many there are if they're counted already. The item and its links are one change.
 */
export function AddSheet({
  eventId,
  actingMember,
  open,
  entries,
  items,
  onClose,
}: {
  readonly eventId: EventId;
  readonly actingMember: MemberId | undefined;
  readonly open: boolean;
  readonly entries: readonly MenuEntry[];
  readonly items: readonly StockItem[];
  readonly onClose: () => void;
}): ReactNode {
  const { prompt, check } = useSheetGuard(open);
  const create = useOptimisticMutation(createStockItem);
  const [step, setStep] = useState<'pick' | 'details'>('pick');
  const [picks, setPicks] = useState<readonly Linkable[]>([]);
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [count, setCount] = useState('');
  const [tried, setTried] = useState(false);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const countRef = useRef<ComponentRef<typeof TextInput>>(null);
  const products = linkableProducts(entries);
  const trimmed = name.trim();
  const clash = items.some((item) => item.name.localeCompare(trimmed, 'ca', { sensitivity: 'base' }) === 0);
  const remaining = count.trim() === '' ? undefined : parseCount(count);
  const nameError = trimmed === '' ? (tried ? m.stock.nameMissing : undefined) : clash ? m.stock.nameTaken : undefined;
  const countError = count.trim() !== '' && remaining === undefined ? m.stock.countInvalid : undefined;

  const close = (): void => {
    setStep('pick');
    setPicks([]);
    setName('');
    setNamed(false);
    setCount('');
    setTried(false);
    onClose();
  };

  const next = (): void => {
    if (picks.length === 0) return;
    // The name follows the pick until the manager types their own.
    if (!named) setName(nameFromPicks(picks));
    setStep('details');
  };

  const add = async (): Promise<void> => {
    setTried(true);
    if (trimmed === '' || clash || countError !== undefined) {
      haptics.warning();
      // The keyboard can hide the inline error on a short tablet.
      const badName = trimmed === '' || clash;
      const field = badName ? nameRef : countRef;
      field.current?.focus();
      toast.error(badName ? (clash ? m.stock.nameTaken : m.stock.nameMissing) : m.stock.countInvalid);
      return;
    }
    const guard = await check({ title: m.stock.addTitle, confirmed: true, action: 'menu.edit', eventId });
    if (guard === null) return;
    create.mutate(
      {
        eventId,
        ...(actingMember === undefined ? {} : { actingMember }),
        localId: newId('stockItem'),
        name: trimmed,
        ...(remaining === undefined ? {} : { remaining }),
        links: targetsOf(currentPicks(products, picks)),
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.stock.added(trimmed) });
        },
      },
    );
    close();
  };

  return (
    <GuardedSheet
      prompt={prompt}
      open={open}
      onClose={close}
      title={step === 'pick' ? m.stock.pickTitle : m.stock.addTitle}
      step={{ key: step, depth: step === 'pick' ? 0 : 1 }}
      onBack={
        step === 'details'
          ? () => {
              setStep('pick');
            }
          : undefined
      }
      backLabel={m.stock.pickTitle}
      footer={
        step === 'pick' ? (
          <Button
            label={m.stock.next}
            variant="primary"
            disabled={picks.length === 0}
            accessibilityHint={m.stock.picked(picks.length)}
            onPress={next}
          />
        ) : (
          <Button
            label={m.stock.add}
            variant="primary"
            onPress={() => {
              void add();
            }}
          />
        )
      }
    >
      {step === 'pick' ? (
        <View style={{ gap: 14 }}>
          <Text variant="sub">{m.stock.pickHint}</Text>
          <StockPicker products={products} picked={picks} items={items} onChange={setPicks} />
        </View>
      ) : (
        <Animated.View entering={fade.entering} style={{ gap: 14 }}>
          <Text variant="sub" numberOfLines={3}>
            {usedByLine(picks)}
          </Text>
          <TextField
            ref={nameRef}
            label={m.stock.name}
            placeholder={m.stock.namePlaceholder}
            hint={m.stock.nameHint}
            value={name}
            onChangeText={(text) => {
              setName(text);
              setNamed(true);
            }}
            maxLength={MAX_STOCK_ITEM_NAME_LENGTH}
            autoCapitalize="sentences"
            returnKeyType="next"
            onSubmitEditing={() => {
              countRef.current?.focus();
            }}
            {...(nameError === undefined ? {} : { error: nameError })}
          />
          <TextField
            ref={countRef}
            label={m.stock.startCount}
            hint={m.stock.startCountHint}
            value={count}
            onChangeText={setCount}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={6}
            returnKeyType="done"
            onSubmitEditing={() => {
              void add();
            }}
            {...(countError === undefined ? {} : { error: countError })}
          />
        </Animated.View>
      )}
    </GuardedSheet>
  );
}

/**
 * «Es ven com» › «Canviar»: the same picker, with what the item counts now ticked. Saving sends all of it as one
 * change; unticking something asks first, as the menu editor does, since it then sells without a limit.
 */
export function LinksSheet({
  eventId,
  actingMember,
  item,
  entries,
  items,
  onClose,
}: {
  readonly eventId: EventId;
  readonly actingMember: MemberId | undefined;
  readonly item: StockItem | undefined;
  readonly entries: readonly MenuEntry[];
  readonly items: readonly StockItem[];
  readonly onClose: () => void;
}): ReactNode {
  const { prompt, check } = useSheetGuard(item !== undefined);
  const save = useOptimisticMutation(setStockLinks);
  const [openFor, setOpenFor] = useState<StockItemId | undefined>(undefined);
  // Kept while the sheet closes, so it slides away with its content.
  const [shown, setShown] = useState<StockItem | undefined>(undefined);
  // The member's own ticks. Until they touch one, the list follows what the item counts now, so a menu that arrives
  // after the sheet opened (or a change on the socket) still shows ticked what's linked.
  const [edited, setEdited] = useState<readonly Linkable[] | undefined>(undefined);
  const products = linkableProducts(entries);
  const target = item ?? shown;
  // Each opening starts from the item's links as they are (state adjusted while rendering, as React recommends).
  if (item?.id !== openFor) {
    setOpenFor(item?.id);
    if (item !== undefined) {
      setShown(item);
      setEdited(undefined);
    }
  }
  if (target === undefined) return null;
  const linked = linkedPicks(products, target.id);
  const picks = edited ?? linked;
  const unchanged = edited === undefined || samePicks(edited, stockItemTargets(entries, target.id));

  const submit = async (): Promise<void> => {
    const sent = currentPicks(products, picks);
    const kept = new Set(sent.map((pick) => pick.key));
    const dropped = linked.filter((thing) => !kept.has(thing.key));
    const guard = await check(
      dropped.length === 0
        ? { title: m.stock.usesTitle(target.name), confirmed: true, action: 'menu.edit', eventId, targetId: target.id }
        : {
            title: m.stock.link.unlinkAsk(m.stock.list(dropped.map((thing) => thing.what))),
            message: m.stock.link.unlinkDetail,
            confirmLabel: m.stock.link.yes,
            action: 'menu.edit',
            eventId,
            targetId: target.id,
          },
    );
    if (guard === null) return;
    save.mutate(
      {
        eventId,
        stockItemId: target.id,
        links: targetsOf(sent),
        version: target.version,
        ...guard,
        ...(actingMember === undefined ? {} : { actingMember }),
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: sent.length === 0 ? m.stock.link.unlinked : m.stock.link.linked(target.name) });
        },
      },
    );
    onClose();
  };

  return (
    <GuardedSheet
      prompt={prompt}
      open={item !== undefined}
      onClose={onClose}
      title={m.stock.usesTitle(target.name)}
      footer={
        <Button
          label={m.stock.save}
          variant="primary"
          disabled={unchanged}
          onPress={() => {
            void submit();
          }}
        />
      }
    >
      <View style={{ gap: 14 }}>
        <Text variant="sub">{m.stock.link.pickHint}</Text>
        <StockPicker products={products} picked={picks} items={items} self={target.id} onChange={setEdited} />
      </View>
    </GuardedSheet>
  );
}
