import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PaymentProvider } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { arrival, fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Card, Glyph, Pill, PressableScale, Screen, SkeletonCard, Text, toast } from '@/ui';

import { InfoBox, NotAllowed } from '../components.tsx';
import { eventSettingsQuery } from '../data/queries.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { setOnlinePaymentProvider } from '../mutations.ts';
import { m } from '../strings.ts';
import { canSwitchTo, onlinePaymentsView, type OnlinePayments, type ProviderOption } from './model.ts';

/**
 * «Eines de responsable» › «Pagaments en línia» (ADR 0015, 0017): who the event's customers pay with on their own
 * phone: Redsys (the default), Paycomet or Stripe. A manager picks; it asks first (and, on a shared device, for a
 * manager's PIN), then switches at once, and the next «Pagar ara» uses it. Managers only, as the API's PATCH requires.
 */
export function OnlinePaymentsScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const change = useOptimisticMutation(setOnlinePaymentProvider);

  const pick = async (provider: PaymentProvider): Promise<void> => {
    if (event === undefined || !canSwitchTo(event.onlinePayments, provider)) return;
    const guard = await guardChange({
      title: m.online.switchAsk(provider),
      message: m.online.switchDetail(provider),
      confirmLabel: m.online.switchYes,
      action: 'event.editSettings',
      eventId,
    });
    if (guard === null) return;
    change.mutate(
      { eventId, provider, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.online.switched(provider) });
        },
      },
    );
  };

  return (
    <Screen
      title={m.online.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : event === undefined ? (
        <SkeletonCard />
      ) : (
        <Animated.View entering={fade.entering}>
          <OnlinePaymentsSetting
            onlinePayments={event.onlinePayments}
            onPick={(provider) => {
              void pick(provider);
            }}
          />
        </Animated.View>
      )}
    </Screen>
  );
}

/**
 * The setting itself, from the event's `onlinePayments`: the choice when another provider is set up, the one that's
 * on when it's the only one, or that none is. Under it, what it covers and what switching does. The gallery shows
 * each state.
 */
export function OnlinePaymentsSetting({
  onlinePayments,
  onPick,
}: {
  readonly onlinePayments: OnlinePayments;
  readonly onPick: (provider: PaymentProvider) => void;
}): ReactNode {
  const view = onlinePaymentsView(onlinePayments);
  return (
    <View style={{ gap: 12 }}>
      {view.kind === 'choice' ? (
        <View role="radiogroup" accessibilityLabel={m.online.pick} style={{ gap: 10 }}>
          {view.options.map((option) => (
            <ProviderRow
              key={option.provider}
              option={option}
              onPress={() => {
                onPick(option.provider);
              }}
            />
          ))}
        </View>
      ) : view.kind === 'only' ? (
        <OnlyProvider provider={view.provider} />
      ) : (
        <InfoBox tone="warn" title={m.online.noneTitle} detail={m.online.noneDetail} />
      )}
      <View style={{ gap: 6, paddingHorizontal: 4 }}>
        <Text variant="sub">{m.online.scope}</Text>
        {view.kind === 'choice' ? <Text variant="sub">{m.online.switchNow}</Text> : null}
      </View>
    </View>
  );
}

/** One provider to pick: its name, what customers pay with there, and a radio mark. One not set up can't be picked. */
function ProviderRow({
  option,
  onPress,
}: {
  readonly option: ProviderOption;
  readonly onPress: () => void;
}): ReactNode {
  const { colors, radii } = useTheme();
  const { provider, selected, available } = option;
  const name = m.online.name[provider];
  const detail = available ? m.online.detail[provider] : m.online.notSetUpTag;
  return (
    <PressableScale
      onPress={onPress}
      // A pick plays the selection tick; the one that's on already does nothing, so it plays nothing.
      haptic={selected ? false : 'selection'}
      disabled={!available}
      role="radio"
      accessibilityLabel={`${name}. ${detail}`}
      accessibilityState={{ checked: selected }}
      style={{
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: radii.card,
        backgroundColor: selected ? colors.primarySoft : available ? colors.surface : colors.surface2,
        borderWidth: 2,
        borderColor: selected ? colors.primary : colors.line,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="section" size={18} {...(available ? {} : { tone: 'secondary' as const })}>
          {name}
        </Text>
        <Text variant="sub">{detail}</Text>
      </View>
      <RadioMark selected={selected} />
    </PressableScale>
  );
}

/** The radio's ring, filled with a check that springs in when it's picked. */
function RadioMark({ selected }: { readonly selected: boolean }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 28,
        height: 28,
        borderRadius: 14,
        borderWidth: selected ? 0 : 2,
        borderColor: colors.text3,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {selected ? (
        <Animated.View
          entering={arrival.entering}
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primary,
          }}
        >
          <Glyph name="check" size={16} color={colors.onPrimary} />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The only provider set up: which one customers pay with, read-only. */
function OnlyProvider({ provider }: { readonly provider: PaymentProvider }): ReactNode {
  const { colors } = useTheme();
  return (
    <Card padding={16}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primarySoft,
          }}
        >
          <Glyph name="card" color={colors.primary} size={22} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text variant="section" size={18}>
            {m.online.name[provider]}
          </Text>
          <Text variant="sub">{`${m.online.detail[provider]}. ${m.online.onlyOne}`}</Text>
        </View>
        <Pill label={m.online.on} tone="ok" />
      </View>
    </Card>
  );
}
