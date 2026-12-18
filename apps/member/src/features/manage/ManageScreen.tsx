import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useOptimisticMutation } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  Badge,
  Banner,
  Button,
  Card,
  Glyph,
  ListRow,
  Pill,
  Screen,
  Skeleton,
  SwitchRow,
  Text,
  toast,
  type GlyphName,
} from '@/ui';

import { CashAmountSetting } from './cash-amount/CashAmountSetting.tsx';
import { ManagerNav, NotAllowed, SectionTitle } from './components.tsx';
import { usingFake } from './data/backend.ts';
import {
  collaboratorsQuery,
  eventSettingsQuery,
  menuEntriesQuery,
  organizationQuery,
  stockItemsQuery,
  unmatchedPaymentsQuery,
  venueMapQuery,
} from './data/queries.ts';
import { guardChange, useManagerAccess } from './guard.tsx';
import { openEvent, reopenEvent, setCustomerOrdering } from './mutations.ts';
import { messageToSend } from './pause.ts';
import { PauseSheet } from './PauseSheet.tsx';
import { PayFirstSetting } from './pay-first/PayFirstSetting.tsx';
import { hubHint as onlinePaymentsHint } from './payments/model.ts';
import { m } from './strings.ts';

type Tool =
  | 'menu'
  | 'stock'
  | 'collaborators'
  | 'stations'
  | 'map'
  | 'assign'
  | 'people'
  | 'cash'
  | 'cards'
  | 'onlinePayments'
  | 'customers'
  | 'metrics';

/** The manager tools (screens.md › Manager tools): the event's state, then one row per tool. */
export function ManageScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen
      title={m.hub.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/profile', params: { eventId } }, label: t.titles.profile } }}
      toolbar={access.allowed ? <ManagerNav eventId={eventId} /> : undefined}
    >
      {access.allowed ? <ManageHub /> : <NotAllowed />}
    </Screen>
  );
}

function ManageHub(): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const entries = useQuery(menuEntriesQuery(eventId)).data;
  const stockItems = useQuery(stockItemsQuery(eventId)).data;
  const collaborators = useQuery(collaboratorsQuery(eventId)).data;
  const map = useQuery(venueMapQuery(eventId)).data;
  const unmatched = useQuery(unmatchedPaymentsQuery(eventId)).data ?? [];
  const organization = useQuery(organizationQuery());
  const open = useOptimisticMutation(openEvent);
  const reopen = useOptimisticMutation(reopenEvent);
  const ordering = useOptimisticMutation(setCustomerOrdering);
  const [pausing, setPausing] = useState(false);
  const [pauseText, setPauseText] = useState<string>(m.hub.pauseTexts.full);

  const go = (tool: Tool): void => {
    const params = { eventId };
    switch (tool) {
      case 'menu':
        router.push({ pathname: '/[eventId]/manage/menu', params });
        return;
      case 'stock':
        router.push({ pathname: '/[eventId]/manage/stock', params });
        return;
      case 'collaborators':
        router.push({ pathname: '/[eventId]/manage/collaborators', params });
        return;
      case 'stations':
        router.push({ pathname: '/[eventId]/manage/stations', params });
        return;
      case 'map':
        router.push({ pathname: '/[eventId]/manage/map', params });
        return;
      case 'assign':
        router.push({ pathname: '/[eventId]/manage/map', params: { ...params, mode: 'assign' } });
        return;
      case 'people':
        router.push({ pathname: '/[eventId]/manage/people', params });
        return;
      case 'cash':
        router.push({ pathname: '/[eventId]/manage/cash', params });
        return;
      case 'cards':
        router.push({ pathname: '/[eventId]/manage/cards', params });
        return;
      case 'onlinePayments':
        router.push({ pathname: '/[eventId]/manage/online-payments', params });
        return;
      case 'customers':
        router.push({ pathname: '/[eventId]/manage/customers', params });
        return;
      case 'metrics':
        router.push({ pathname: '/[eventId]/metrics', params });
    }
  };

  const askOpen = async (): Promise<void> => {
    if (event === undefined) return;
    const guard = await guardChange({
      title: m.hub.openAsk(event.name),
      message: m.hub.openDetail,
      confirmLabel: m.hub.openYes,
      action: 'event.open',
      eventId,
    });
    if (guard === null) return;
    open.mutate(
      { eventId, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.hub.opened });
        },
      },
    );
  };

  const askReopen = async (): Promise<void> => {
    if (event === undefined) return;
    const guard = await guardChange({
      title: m.close.reopenAsk(event.name),
      message: m.close.reopenDetail,
      confirmLabel: m.close.reopenYes,
      action: 'event.reopen',
      eventId,
    });
    if (guard === null) return;
    reopen.mutate({ eventId, ...guard });
  };

  const resumeOrdering = async (): Promise<void> => {
    const guard = await guardChange({
      title: m.hub.resumeAsk,
      confirmLabel: m.hub.resumeYes,
      action: 'customerOrdering.pause',
      eventId,
    });
    if (guard === null) return;
    ordering.mutate(
      { eventId, paused: false, ...guard },
      {
        onSuccess: () => {
          toast.show({ message: m.hub.resumed });
        },
      },
    );
  };

  /** The sheet already asked; a shared tablet still wants a manager's PIN. */
  const pauseOrdering = async (): Promise<void> => {
    const guard = await guardChange({
      title: m.hub.pauseAsk,
      action: 'customerOrdering.pause',
      eventId,
      confirmed: true,
    });
    if (guard === null) return;
    const message = messageToSend(pauseText, m.hub.pauseTexts);
    haptics.success();
    ordering.mutate(
      { eventId, paused: true, ...(message === undefined ? {} : { message }), ...guard },
      {
        onSuccess: () => {
          toast.show({ message: m.hub.paused });
        },
      },
    );
    setPausing(false);
  };

  const toggleOrdering = (accepting: boolean): void => {
    if (accepting) {
      void resumeOrdering();
      return;
    }
    setPauseText(m.hub.pauseTexts.full);
    setPausing(true);
  };

  const orderingHint = (state: { readonly paused: boolean; readonly message?: string }): string => {
    if (!state.paused) return m.hub.customerOrdersOn;
    return state.message === undefined ? m.hub.customerOrdersOff : m.hub.customerOrdersSay(state.message);
  };

  const tool = (
    name: Tool,
    title: string,
    glyph: GlyphName,
    subtitle?: string,
    trailing?: ReactNode,
    divider = true,
  ): ReactNode => (
    <ListRow
      key={name}
      title={title}
      {...(subtitle === undefined ? {} : { subtitle })}
      leading={
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primarySoft,
          }}
        >
          <Glyph name={glyph} color={colors.primary} size={22} />
        </View>
      }
      {...(trailing === undefined ? {} : { trailing })}
      onPress={() => {
        go(name);
      }}
      divider={divider}
    />
  );

  const noOrganization = organization.data === null;
  const status = event?.status;
  return (
    <>
      {__DEV__ && usingFake ? (
        <Banner tone="info" glyph="info" title="Dades de prova (EXPO_PUBLIC_FAKE_MANAGE)" />
      ) : null}
      <SectionTitle title={m.hub.event} />
      <Card padding={16} style={{ gap: 14 }}>
        {event === undefined ? (
          <Skeleton height={64} />
        ) : (
          <Animated.View entering={fade.entering} style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text variant="name" size={20} numberOfLines={2}>
                  {event.name}
                </Text>
                <Pill
                  label={m.hub.status[event.status]}
                  tone={event.status === 'open' ? 'ok' : event.status === 'draft' ? 'warn' : 'neutral'}
                />
              </View>
            </View>
            {status === 'draft' ? (
              <>
                {noOrganization ? <Banner tone="warn" glyph="warning" title={m.hub.needsOrganization} /> : null}
                <Button
                  label={m.hub.open}
                  variant="primary"
                  icon="check"
                  disabled={noOrganization}
                  loading={open.isPending}
                  onPress={() => {
                    void askOpen();
                  }}
                />
                <PayFirstSetting event={event} />
                <CashAmountSetting event={event} />
              </>
            ) : null}
            {status === 'open' ? (
              <>
                <SwitchRow
                  label={m.hub.customerOrders}
                  hint={orderingHint(event.customerOrdering)}
                  value={!event.customerOrdering.paused}
                  onChange={toggleOrdering}
                  showWord
                />
                <PayFirstSetting event={event} />
                <CashAmountSetting event={event} />
                <Button
                  label={m.hub.close}
                  variant="plain"
                  icon="lock"
                  onPress={() => {
                    router.push({ pathname: '/[eventId]/manage/close', params: { eventId } });
                  }}
                />
              </>
            ) : null}
            {status === 'closed' ? (
              <View style={{ gap: 10 }}>
                <Button
                  label={m.close.report}
                  variant="plain"
                  icon="chart"
                  onPress={() => {
                    router.push({ pathname: '/[eventId]/manage/close', params: { eventId } });
                  }}
                />
                <Button
                  label={m.hub.reopen}
                  variant="soft"
                  loading={reopen.isPending}
                  onPress={() => {
                    void askReopen();
                  }}
                />
              </View>
            ) : null}
          </Animated.View>
        )}
      </Card>

      <PauseSheet
        open={pausing}
        text={pauseText}
        onChangeText={setPauseText}
        onPause={() => {
          void pauseOrdering();
        }}
        onClose={() => {
          setPausing(false);
        }}
      />

      <SectionTitle title={m.hub.tools} />
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {tool('menu', m.hub.menu, 'menu', entries === undefined ? undefined : m.hub.menuHint(entries.length))}
        {tool(
          'stock',
          m.hub.stock,
          'stock',
          stockItems === undefined ? undefined : m.stock.hubHint(stockItems.length),
          stockItems?.some((item) => item.remaining === 0) === true ? (
            <Pill label={m.stock.soldOut} tone="warn" />
          ) : undefined,
        )}
        {tool(
          'collaborators',
          m.hub.collaborators,
          'gift',
          collaborators === undefined ? undefined : m.collaborators.hubHint(collaborators.length),
          collaborators?.some(
            (collaborator) => collaborator.allowance !== undefined && collaborator.used > collaborator.allowance,
          ) === true ? (
            <Pill label={m.collaborators.overHub} tone="warn" />
          ) : undefined,
        )}
        {tool('stations', m.hub.stations, 'station')}
        {tool('map', m.hub.map, 'map', map === undefined ? undefined : m.hub.mapHint(map.tables.length))}
        {tool('assign', m.hub.assign, 'table', m.hub.assignHint)}
        {tool('people', m.hub.people, 'users', m.hub.peopleHint)}
        {tool('cash', m.hub.cash, 'cash', m.hub.cashHint)}
        {tool(
          'cards',
          m.hub.cards,
          'tapToPay',
          m.hub.cardsHint(unmatched.length),
          unmatched.length > 0 ? <Badge count={unmatched.length} /> : undefined,
        )}
        {tool(
          'onlinePayments',
          m.hub.onlinePayments,
          'card',
          event === undefined ? undefined : onlinePaymentsHint(event.onlinePayments),
        )}
        {tool('customers', m.hub.customers, 'shield', m.hub.customersHint)}
        {tool('metrics', m.hub.metrics, 'chart', undefined, undefined, false)}
      </Card>
    </>
  );
}
