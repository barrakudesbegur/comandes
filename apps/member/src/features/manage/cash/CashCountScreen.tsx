import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatEur, type CashBoxId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { useBump } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Divider,
  EmptyState,
  IconButton,
  Pill,
  Screen,
  SkeletonCard,
  Text,
  TextField,
  textStyle,
  toast,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { cashBoxesQuery } from '../data/queries.ts';
import type { CashBox } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { countCashBox } from '../mutations.ts';
import {
  COUNT_DENOMINATIONS,
  countTotal,
  denominationLabel,
  difference,
  differenceLabel,
  hasSmallCoins,
  NO_COUNTS,
  piecesOf,
  rowTotal,
  setPieces,
  stepPieces,
  type Counts,
  type Denomination,
} from './count.ts';
import { cashStrings as c } from './strings.ts';

/**
 * Counting one box by notes and coins (CloseEvent.dc.html › COUNT CALCULATOR). The rows' breakdown stays on this
 * device while the app runs, so «Revisar» opens it as it was left; the API keeps only the total and the note.
 */
const drafts = new Map<string, Counts>();

export function CashCountScreen({ boxId }: { readonly boxId: CashBoxId }): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const query = useQuery({ ...cashBoxesQuery(eventId), enabled: access.allowed });
  const box = query.data?.find((candidate) => candidate.id === boxId);
  if (access.allowed && box !== undefined) return <Calculator box={box} eyebrow={eyebrow} />;
  return (
    <Screen
      title={c.countTitle}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage/cash', params: { eventId } }, label: c.back } }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : query.isPending ? (
        <SkeletonCard lines={6} />
      ) : (
        <EmptyState title={c.notFound} stickers={['placeholder']} />
      )}
    </Screen>
  );
}

function back(eventId: string): void {
  if (router.canGoBack()) router.back();
  else router.replace({ pathname: '/[eventId]/manage/cash', params: { eventId } });
}

function Calculator({ box, eyebrow }: { readonly box: CashBox; readonly eyebrow: string | undefined }): ReactNode {
  const eventId = useEventId();
  const insets = useSafeAreaInsets();
  const draftKey = `${eventId}:${box.id}`;
  const [counts, setCounts] = useState<Counts>(() => drafts.get(draftKey) ?? NO_COUNTS);
  const [note, setNote] = useState(box.count?.note ?? '');
  const [showSmall, setShowSmall] = useState(() => hasSmallCoins(drafts.get(draftKey) ?? NO_COUNTS));
  const save = useOptimisticMutation(countCashBox);
  const total = countTotal(counts);
  // A count in progress lives only while the app runs: no update reloads the app under it.
  useHoldUpdates(total > 0);
  const gap = difference(total, box.expectedCents);
  const bump = useBump(total, 0.06);

  const update = (next: Counts): void => {
    drafts.set(draftKey, next);
    setCounts(next);
  };

  const submit = async (): Promise<void> => {
    const label = differenceLabel(gap);
    const guard = await guardChange({
      title: c.saveAsk(box.label, total),
      message: c.saveDetail(label),
      confirmLabel: c.saveYes,
      action: 'cashBox.count',
      eventId,
      targetId: box.id,
    });
    if (guard === null) return;
    save.mutate(
      { eventId, boxId: box.id, countedCents: total, note, ...guard },
      {
        onSuccess: () => {
          if (gap.kind === 'even') haptics.success();
          else haptics.warning();
          toast.show({ message: c.saved(box.label, label) });
          back(eventId);
        },
      },
    );
  };

  const rows = COUNT_DENOMINATIONS.filter((denomination) => showSmall || !denomination.small);
  const notes = rows.filter((denomination) => denomination.kind === 'note');
  const coins = rows.filter((denomination) => denomination.kind === 'coin');

  const sum = (
    <View style={{ position: 'absolute', left: 12, right: 12, bottom: 12 + insets.bottom }} pointerEvents="box-none">
      <Card padding={14} style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <View style={{ gap: 3 }}>
            <Text variant="label">{c.total}</Text>
            <Animated.View style={bump}>
              <Text variant="amount" size={36}>
                {formatEur(total)}
              </Text>
            </Animated.View>
          </View>
          <View accessibilityLiveRegion="polite">
            <Pill
              size="md"
              label={differenceLabel(gap)}
              tone={gap.kind === 'even' ? 'ok' : gap.kind === 'over' ? 'warn' : 'bad'}
            />
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            label={c.clear}
            variant="soft"
            disabled={total === 0}
            onPress={() => {
              update(NO_COUNTS);
            }}
          />
          <Button
            label={c.save}
            variant="primary"
            loading={save.isPending}
            style={{ flex: 1 }}
            onPress={() => {
              void submit();
            }}
          />
        </View>
      </Card>
    </View>
  );

  return (
    <Screen
      title={c.countTitle}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      contentStyle={{ paddingBottom: 200 + insets.bottom }}
      overlay={sum}
      back={{ fallback: { href: { pathname: '/[eventId]/manage/cash', params: { eventId } }, label: c.back } }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <Text variant="label">{c.kind[box.kind]}</Text>
          <Text variant="heading" size={30} accessibilityRole="header">
            {box.label}
          </Text>
          <Text variant="sub">{c.breakdown(box.floatCents, box.paymentsCents, box.refundsCents)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 3 }}>
          <Text variant="label">{c.expected}</Text>
          <Text variant="amount" size={26}>
            {formatEur(box.expectedCents)}
          </Text>
        </View>
      </View>

      <Group title={c.notes} rows={notes} counts={counts} onChange={update} />
      <Group title={c.coins} rows={coins} counts={counts} onChange={update} />
      {showSmall ? null : (
        <Button
          label={c.showSmall}
          size="sm"
          variant="soft"
          icon="plus"
          accessibilityHint={c.smallCoinsHint}
          onPress={() => {
            setShowSmall(true);
          }}
        />
      )}

      <TextField label={c.note} placeholder={c.notePlaceholder} value={note} onChangeText={setNote} maxLength={200} />
    </Screen>
  );
}

function Group({
  title,
  rows,
  counts,
  onChange,
}: {
  readonly title: string;
  readonly rows: readonly Denomination[];
  readonly counts: Counts;
  readonly onChange: (next: Counts) => void;
}): ReactNode {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="h" size={16} style={{ marginHorizontal: 2 }}>
        {title}
      </Text>
      <Card padding={14} style={{ paddingVertical: 4 }}>
        {rows.map((denomination, index) => (
          <View key={denomination.valueCents}>
            <Row denomination={denomination} counts={counts} onChange={onChange} />
            {index < rows.length - 1 ? <Divider /> : null}
          </View>
        ))}
      </Card>
    </View>
  );
}

function Row({
  denomination,
  counts,
  onChange,
}: {
  readonly denomination: Denomination;
  readonly counts: Counts;
  readonly onChange: (next: Counts) => void;
}): ReactNode {
  const { colors } = useTheme();
  const value = denomination.valueCents;
  const label = denominationLabel(value);
  const pieces = piecesOf(counts, value);
  const subtotal = rowTotal(counts, denomination);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingVertical: 6 }}>
      <Text variant="name" size={20} style={{ width: 78 }} numberOfLines={1}>
        {label}
      </Text>
      <IconButton
        glyph="minus"
        accessibilityLabel={c.oneLess(label)}
        disabled={pieces === 0}
        onPress={() => {
          onChange(stepPieces(counts, value, -1));
        }}
      />
      <TextInput
        value={pieces === 0 ? '' : String(pieces)}
        placeholder="0"
        placeholderTextColor={colors.text3}
        onChangeText={(text) => {
          onChange(setPieces(counts, value, Number(text.replaceAll(/\D/gu, ''))));
        }}
        keyboardType="number-pad"
        inputMode="numeric"
        selectTextOnFocus
        maxLength={4}
        accessibilityLabel={c.pieces(label)}
        style={[
          textStyle('amount', 22),
          {
            width: 56,
            minHeight: 44,
            textAlign: 'center',
            color: colors.text,
            borderRadius: 14,
            backgroundColor: colors.surface2,
            outlineWidth: 0,
          },
        ]}
      />
      <IconButton
        glyph="plus"
        accessibilityLabel={c.oneMore(label)}
        onPress={() => {
          onChange(stepPieces(counts, value, 1));
        }}
      />
      <Text
        variant="bodyStrong"
        tone={subtotal === 0 ? 'secondary' : 'default'}
        align="right"
        numberOfLines={1}
        style={{ flex: 1 }}
      >
        {formatEur(subtotal)}
      </Text>
    </View>
  );
}
