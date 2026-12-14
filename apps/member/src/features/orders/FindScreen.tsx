import { router } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View, useWindowDimensions } from 'react-native';

import type { Order } from '@/api';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { Keypad, Screen, Text, useBottomClearance } from '@/ui';

import { typeOnPad, type FindScope, type FoundOrder } from './find.ts';
import { FindField, OrderFinder } from './Finder.tsx';
import { s } from './strings.ts';

/**
 * «Cercar comandes» (docs/plan-order-finder.md), from the bar view's header: any order of the event, by number, table,
 * name, time, amount, a payment's reference or who handled it, and where it is now. A result opens the order's detail
 * over it (every action lives there, behind «Qui ets?» on a shared tablet); back comes here with the search as it was,
 * and back again to the bar. Looking needs nobody picked: it changes nothing.
 *
 * On a tablet the box sits over a number pad, since most questions are a number («la 23?»): two taps, no keyboard
 * covering the results. The box isn't focused at first there (Apple: not on an iPad with only the on-screen keyboard),
 * except on the web, where a laptop's keys type straight in. On a phone it's focused, with the iPhone's numbers first.
 */
const WIDE = 760;
const SIDE = 18;

export function FindScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const { width } = useWindowDimensions();
  const clearance = useBottomClearance();
  const wide = width >= WIDE;
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<FindScope>('all');
  const firstRef = useRef<Order | undefined>(undefined);
  const onResults = useCallback((found: readonly FoundOrder[]) => {
    firstRef.current = found[0]?.order;
  }, []);

  const open = (order: Pick<Order, 'id'>): void => {
    router.push({ pathname: '/[eventId]/order/[orderId]', params: { eventId, orderId: order.id } });
  };
  const field = (
    <FindField
      value={query}
      onChangeText={setQuery}
      autoFocus={!wide || Platform.OS === 'web'}
      onSubmit={() => {
        const first = firstRef.current;
        if (first !== undefined) open(first);
      }}
    />
  );
  const finder = (
    <OrderFinder
      eventId={eventId}
      query={query}
      scope={scope}
      onScope={setScope}
      onOpen={open}
      onResults={onResults}
      inset={SIDE}
    />
  );

  return (
    <Screen
      title={s.find.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/bar', params: { eventId } }, label: t.titles.bar } }}
      width={wide ? 'wide' : 'phone'}
      scroll={!wide}
      {...(wide
        ? {}
        : {
            toolbar: (
              <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12 }}>
                {field}
              </View>
            ),
          })}
    >
      {wide ? (
        <View style={{ flex: 1, flexDirection: 'row', gap: 22, paddingHorizontal: SIDE }}>
          <View style={{ width: 300, gap: 14, paddingTop: 4 }}>
            <View style={{ flexDirection: 'row' }}>{field}</View>
            <View role="group" accessibilityLabel={s.find.pad}>
              <Keypad
                decimal={false}
                keyHeight={64}
                onKey={(key) => {
                  setQuery((current) => typeOnPad(current, key));
                }}
              />
            </View>
            <Text variant="sub">{s.find.hint}</Text>
          </View>
          <ScrollView
            style={{ flex: 1 }}
            // Rows stay readable on a wide screen: what they say is on the left, the time on the right.
            contentContainerStyle={{ paddingTop: 4, paddingBottom: clearance + 24, maxWidth: 880 }}
            keyboardShouldPersistTaps="handled"
          >
            {finder}
          </ScrollView>
        </View>
      ) : (
        finder
      )}
    </Screen>
  );
}
