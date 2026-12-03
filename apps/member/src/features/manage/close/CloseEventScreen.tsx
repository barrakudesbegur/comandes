import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useOptimisticMutation, type Order } from '@/api';
import { clockTime } from '@/features/metrics/format';
import { ReportLinks } from '@/features/metrics/links';
import { fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  BackChip,
  Banner,
  Button,
  Card,
  Divider,
  Glyph,
  Pill,
  readAs,
  Screen,
  SkeletonCard,
  Sticker,
  SuccessCheck,
  Text,
  toast,
  useBottomClearance,
} from '@/ui';

import { BoxRow, hasActivity } from '../cash/BoxRow.tsx';
import { difference, differenceLabel } from '../cash/count.ts';
import { ManagerNav, NotAllowed } from '../components.tsx';
import { cashBoxesQuery, eventSettingsQuery, openOrdersForManagerQuery } from '../data/queries.ts';
import type { CashBox } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { closeEvent, reopenEvent } from '../mutations.ts';
import { m } from '../strings.ts';
import { closeStrings as s } from './strings.ts';

type Step = 1 | 2 | 3;

/**
 * «Tancar l'esdeveniment» (screens.md › Manager tools › The event, CloseEvent.dc.html): what's left (open orders,
 * which the closing hands over), counting each cash box, then the final report and the close itself. A closed event
 * opens on «Esdeveniment tancat», with the links and «Tornar-lo a obrir».
 */
export function CloseEventScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const closed = event?.status === 'closed';
  return (
    <Screen
      scroll={false}
      title={closed ? s.closedTitle : s.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
      toolbar={access.allowed ? <ManagerNav eventId={eventId} /> : undefined}
    >
      {!access.allowed ? (
        <Body>
          <NotAllowed />
        </Body>
      ) : event === undefined ? (
        <Body>
          <SkeletonCard lines={3} />
        </Body>
      ) : event.status === 'draft' ? (
        <Body>
          <Banner
            tone="warn"
            glyph="warning"
            title={s.notOpen}
            detail={s.notOpenDetail}
            action={
              <Button
                label={s.toManage}
                size="sm"
                variant="plain"
                onPress={() => {
                  router.replace({ pathname: '/[eventId]/manage', params: { eventId } });
                }}
              />
            }
          />
        </Body>
      ) : closed ? (
        <Body>
          <Closed name={event.name} closedAt={event.closedAt} />
        </Body>
      ) : (
        <Wizard name={event.name} />
      )}
    </Screen>
  );
}

// The steps -----------------------------------------------------------------------------------------------------------

function StepPills({ step }: { readonly step: Step }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const labels = [s.steps.orders, s.steps.boxes, s.steps.report];
  return (
    <View accessibilityRole="list" accessibilityLabel={s.stepsLabel} style={{ flexDirection: 'row', gap: 6 }}>
      {labels.map((label, index) => {
        const n = index + 1;
        const done = n < step;
        const current = n === step;
        return (
          <View
            key={label}
            {...readAs(`${String(n)}. ${label}${done ? `, ${s.stepDone}` : current ? `, ${s.stepNow}` : ''}`)}
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 44,
              paddingVertical: 6,
              paddingLeft: 6,
              paddingRight: 10,
              borderRadius: 999,
              backgroundColor: current ? colors.primary : done ? colors.okBg : colors.surface,
              boxShadow: boxShadow(current ? theme.shadows.card : theme.shadows.small),
            }}
          >
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: current ? colors.onPrimary : done ? colors.okStrong : colors.surface2,
              }}
            >
              {done ? (
                <Glyph name="check" color={colors.onOkStrong} size={15} strokeWidth={3.4} />
              ) : (
                <Text variant="label" size={14} color={current ? colors.primary : colors.text2}>
                  {String(n)}
                </Text>
              )}
            </View>
            <Text
              variant="label"
              size={13}
              numberOfLines={1}
              style={{ flexShrink: 1 }}
              color={current ? colors.onPrimary : done ? colors.okText : colors.text2}
            >
              {label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/**
 * The screen's scrolling body. The wizard gives each step its own (keyed by the step), so a step always opens at its
 * top, while the step pills stay put above it, as in the mockup.
 */
function Body({ children }: { readonly children: ReactNode }): ReactNode {
  const clearance = useBottomClearance();
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: clearance, gap: 12 }}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

function Wizard({ name }: { readonly name: string }): ReactNode {
  const [step, setStep] = useState<Step>(1);
  return (
    <>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <StepPills step={step} />
      </View>
      <Body key={step}>
        <Animated.View entering={fade.entering} style={{ gap: 12 }}>
          {step === 1 ? (
            <Leftovers
              onNext={() => {
                setStep(2);
              }}
            />
          ) : step === 2 ? (
            <Counting
              onBack={() => {
                setStep(1);
              }}
              onNext={() => {
                setStep(3);
              }}
            />
          ) : (
            <Final
              name={name}
              onBack={() => {
                setStep(2);
              }}
            />
          )}
        </Animated.View>
      </Body>
    </>
  );
}

// Step 1: what's still open ------------------------------------------------------------------------------------------

function handoverLabel(order: Order): string {
  switch (order.handover.kind) {
    case 'pickup':
      return s.pickup;
    case 'onTheSpot':
      return s.onTheSpot;
    case 'delivery':
      return order.handover.destination.kind === 'table'
        ? s.table(order.handover.destination.tableLabel)
        : order.handover.destination.place;
  }
}

function linesLabel(order: Order): string {
  return order.lines
    .filter((line) => line.removed === undefined)
    .map((line) => {
      if (line.kind === 'customAmount') return line.description;
      const details = [line.variantName, ...line.options.map((option) => option.name)].filter(
        (part): part is string => part !== undefined,
      );
      return `${String(line.quantity)} × ${line.productName}${details.length === 0 ? '' : ` (${details.join(', ')})`}`;
    })
    .join(', ');
}

function Leftovers({ onNext }: { readonly onNext: () => void }): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const query = useQuery(openOrdersForManagerQuery(eventId));
  if (query.isPending) return <SkeletonCard lines={3} />;
  const orders = query.data ?? [];
  return (
    <>
      <Text variant="section" size={22} accessibilityRole="header">
        {s.leftovers(orders.length)}
      </Text>
      {orders.length === 0 ? <Text variant="sub">{s.noLeftovers}</Text> : null}
      {orders.map((order) => {
        const unpaid = order.money.balanceCents > 0;
        const first = order.lines.find((line) => line.kind === 'menuEntry');
        return (
          <Animated.View key={order.id} entering={listItem.entering}>
            <Card
              padding={12}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                backgroundColor: unpaid ? colors.badBg : colors.surface,
              }}
            >
              <Sticker
                source={
                  first?.kind === 'menuEntry' && first.illustration !== undefined ? first.illustration : undefined
                }
                size={50}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <View
                  style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}
                >
                  <Text variant="name" style={{ flexShrink: 1 }}>
                    {s.orderTitle(order.number, unpaid ? order.money.balanceCents : order.money.dueCents, unpaid)}
                  </Text>
                  {unpaid ? null : <Pill label={s.paid} tone="ok" />}
                </View>
                <Text variant="body" size={14} tone="secondary">
                  {[t.orders.status[order.status], handoverLabel(order), linesLabel(order)].join(' · ')}
                </Text>
                {unpaid ? (
                  <View style={{ gap: 4, marginTop: 4 }}>
                    <Button
                      label={s.chargeFirst}
                      size="sm"
                      icon="cash"
                      onPress={() => {
                        router.push({
                          pathname: '/[eventId]/comandes/[orderId]',
                          params: { eventId, orderId: order.id },
                        });
                      }}
                    />
                    <Text variant="sub">{s.chargeHint}</Text>
                  </View>
                ) : null}
              </View>
            </Card>
          </Animated.View>
        );
      })}
      <Text variant="body" size={14} tone="secondary">
        {s.awaitingNote}
      </Text>
      <Button label={s.continue} variant="primary" onPress={onNext} />
    </>
  );
}

// Step 2: count each box -------------------------------------------------------------------------------------------

function toCount(boxes: readonly CashBox[]): CashBox[] {
  return boxes.filter(hasActivity);
}

function Counting({ onBack, onNext }: { readonly onBack: () => void; readonly onNext: () => void }): ReactNode {
  const eventId = useEventId();
  const query = useQuery(cashBoxesQuery(eventId));
  if (query.isPending) return <SkeletonCard lines={4} />;
  const boxes = query.data ?? [];
  const required = toCount(boxes);
  const counted = required.filter((box) => box.count !== undefined).length;
  const missing = required.length - counted;
  return (
    <>
      <BackChip label={s.backToOrders} onPress={onBack} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <Text variant="section" size={22} accessibilityRole="header">
          {s.countEach}
        </Text>
        <Text variant="label" size={14}>
          {s.countedOf(counted, required.length)}
        </Text>
      </View>
      {boxes.map((box) => (
        <Animated.View key={box.id} entering={listItem.entering} layout={listItem.layout}>
          {hasActivity(box) ? (
            <BoxRow
              box={box}
              onPress={() => {
                router.push({ pathname: '/[eventId]/manage/cash/[boxId]', params: { eventId, boxId: box.id } });
              }}
            />
          ) : (
            <BoxRow box={box} footer={<Text variant="sub">{s.noActivity}</Text>} />
          )}
        </Animated.View>
      ))}
      <Button
        label={missing === 0 ? s.toReport : s.missing(missing)}
        variant="primary"
        disabled={missing > 0}
        onPress={onNext}
      />
    </>
  );
}

// Step 3: the report and the close -------------------------------------------------------------------------------------

function Final({ name, onBack }: { readonly name: string; readonly onBack: () => void }): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const boxes = useQuery(cashBoxesQuery(eventId)).data ?? [];
  const orders = useQuery(openOrdersForManagerQuery(eventId)).data ?? [];
  const close = useOptimisticMutation(closeEvent);
  const required = toCount(boxes);
  const expected = cents(boxes.reduce((sum, box) => sum + box.expectedCents, 0));
  const counted = cents(boxes.reduce((sum, box) => sum + (box.count?.countedCents ?? 0), 0));
  const countedBoxes = required.filter((box) => box.count !== undefined).length;
  const gap = difference(counted, expected);
  const rows: readonly { label: string; value: string; bad?: boolean }[] = [
    { label: s.closedOrders, value: String(orders.length) },
    { label: s.boxesCounted, value: s.ofTotal(countedBoxes, required.length) },
    { label: s.cashExpected, value: formatEur(expected) },
    { label: s.cashCounted, value: formatEur(counted) },
    { label: s.cashDifference, value: differenceLabel(gap), bad: gap.kind === 'short' },
  ];

  const askClose = async (): Promise<void> => {
    const guard = await guardChange({
      title: s.closeAsk(name),
      message: s.closeDetail,
      confirmLabel: s.closeYes,
      tone: 'danger',
      action: 'event.close',
      eventId,
    });
    if (guard === null) return;
    close.mutate(
      { eventId, ...guard },
      {
        onSuccess: () => {
          haptics.success();
        },
      },
    );
  };

  return (
    <>
      <BackChip label={s.backToBoxes} onPress={onBack} />
      <Card padding={16} style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            aria-hidden
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.okStrong,
            }}
          >
            <Glyph name="check" color={colors.onOkStrong} size={22} strokeWidth={3.2} />
          </View>
          <Text variant="heading" size={30} accessibilityRole="header">
            {s.reportReady}
          </Text>
        </View>
        <View>
          {rows.map((row, index) => (
            <View key={row.label}>
              <View
                {...readAs(`${row.label}: ${row.value}`)}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  paddingVertical: 10,
                }}
              >
                <Text variant="bodyStrong" size={14} style={{ flex: 1 }}>
                  {row.label}
                </Text>
                <Text variant="amount" size={16} tone={row.bad === true ? 'bad' : 'default'}>
                  {row.value}
                </Text>
              </View>
              {index < rows.length - 1 ? <Divider /> : null}
            </View>
          ))}
        </View>
      </Card>
      <ReportLinks eventId={eventId} />
      <View
        style={{ gap: 6, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.warnBg }}
      >
        <Text variant="h" size={16}>
          {s.whenClosing}
        </Text>
        {s.consequences.map((line) => (
          <View key={line} style={{ flexDirection: 'row', gap: 8 }}>
            <Text variant="bodyStrong" size={14} aria-hidden>
              •
            </Text>
            <Text variant="bodyStrong" size={14} style={{ flex: 1 }}>
              {line}
            </Text>
          </View>
        ))}
      </View>
      <Button
        label={s.close}
        variant="primary"
        size="lg"
        icon="lock"
        loading={close.isPending}
        onPress={() => {
          void askClose();
        }}
      />
    </>
  );
}

// Closed ----------------------------------------------------------------------------------------------------------------

function Closed({ name, closedAt }: { readonly name: string; readonly closedAt: string | undefined }): ReactNode {
  const eventId = useEventId();
  const reopen = useOptimisticMutation(reopenEvent);
  const askReopen = async (): Promise<void> => {
    const guard = await guardChange({
      title: s.reopenAsk(name),
      message: s.reopenDetail,
      confirmLabel: s.reopenYes,
      action: 'event.reopen',
      eventId,
    });
    if (guard === null) return;
    reopen.mutate(
      { eventId, ...guard },
      {
        onSuccess: () => {
          toast.show({ message: s.reopened });
        },
      },
    );
  };
  return (
    <Animated.View entering={fade.entering} style={{ alignItems: 'center', gap: 14, paddingTop: 12 }}>
      <View aria-hidden style={{ width: 250, height: 170 }}>
        <Sticker source="product-cervesa" size={96} tilt={-12} style={{ position: 'absolute', left: 0, top: 30 }} />
        <Sticker source="product-combinat" size={96} tilt={12} style={{ position: 'absolute', right: 0, top: 30 }} />
        <Sticker
          source="product-cartro-normal"
          size={120}
          tilt={3}
          style={{ position: 'absolute', left: 65, top: 0 }}
        />
        <View style={{ position: 'absolute', left: 125 - 34, bottom: 0 }}>
          <SuccessCheck size={68} confetti={false} haptic={false} />
        </View>
      </View>
      <Text variant="hero" size={38} align="center" accessibilityRole="header">
        {s.closed}
      </Text>
      <Text variant="lead" tone="secondary" align="center">
        {s.closedLine(name, closedAt === undefined ? undefined : clockTime(closedAt))}
      </Text>
      <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 10 }}>
        <ReportLinks eventId={eventId} stacked />
        <Button
          label={s.reopen}
          variant="soft"
          loading={reopen.isPending}
          onPress={() => {
            void askReopen();
          }}
        />
      </View>
    </Animated.View>
  );
}
