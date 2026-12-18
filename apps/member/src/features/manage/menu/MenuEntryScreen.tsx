import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  cents,
  formatEur,
  isCustomerVisible,
  isOffSaleToCustomersOnly,
  vatRate,
  type Cents,
  type EventId,
  type MenuEntryId,
  type StationId,
} from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useOptimisticMutation, type MenuEntry } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { cardColor, categoryTone, useTheme } from '@/theme';
import {
  AgeSign,
  Banner,
  Button,
  Card,
  Chip,
  Divider,
  EmptyState,
  entrySticker,
  Glyph,
  IconButton,
  MembersOnlyPill,
  Screen,
  SegmentedControl,
  Skeleton,
  Sticker,
  SwitchRow,
  PriceLabelPill,
  Text,
  TextField,
  toast,
} from '@/ui';

import { NotAllowed, SectionTitle } from '../components.tsx';
import {
  categoriesQuery,
  menuEntriesQuery,
  priceHistoryQuery,
  rosterQuery,
  stationsQuery,
  stockItemsQuery,
} from '../data/queries.ts';
import type { PriceChange } from '../data/types.ts';
import { when } from '../format.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { deleteMenuEntry, updateMenuEntry } from '../mutations.ts';
import { m } from '../strings.ts';
import { manualSoldOutOptionIds, priceSetByApi, type MenuEntryPatch } from './model.ts';
import { PriceSheet, type PriceEdit, type PriceResult } from './PriceSheet.tsx';
import { StockLinkSheet, StockLinks, type LinkEdit } from './StockLinks.tsx';

const VAT_RATES = [0, 4, 10, 21] as const;

/** One menu entry (ManagerMenu.dc.html › ENTRY): prices, history, availability, sold-out options, station, visibility. */
export function MenuEntryScreen({ entryId }: { readonly entryId: MenuEntryId }): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const entries = useQuery(menuEntriesQuery(eventId));
  const entry = entries.data?.find((candidate) => candidate.id === entryId);
  return (
    <Screen
      title={entry?.name ?? m.menu.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage/menu', params: { eventId } }, label: m.menu.back } }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : entry === undefined ? (
        entries.isPending ? (
          <Skeleton height={136} radius={26} />
        ) : (
          <EmptyState title={m.menu.title} detail={m.menu.emptyDetail} />
        )
      ) : (
        <EntryEditor eventId={eventId} entry={entry} />
      )}
    </Screen>
  );
}

function EntryEditor({ eventId, entry }: { readonly eventId: EventId; readonly entry: MenuEntry }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const categories = useQuery(categoriesQuery()).data ?? [];
  const stations = useQuery(stationsQuery(eventId)).data ?? [];
  const history = useQuery(priceHistoryQuery(eventId, entry.id));
  const roster = useQuery(rosterQuery(eventId)).data ?? [];
  const update = useOptimisticMutation(updateMenuEntry);
  const remove = useOptimisticMutation(deleteMenuEntry);
  const [edit, setEdit] = useState<(PriceEdit & { readonly target: Target }) | undefined>(undefined);
  const [left, setLeft] = useState<number | undefined>(undefined);
  const [linking, setLinking] = useState<LinkEdit | undefined>(undefined);
  const [reason, setReason] = useState('');
  const stockItems = useQuery(stockItemsQuery(eventId)).data;

  const categoryIndex = categories.findIndex((category) => category.id === entry.categoryId);
  const category = categories[categoryIndex];
  const out = entry.availability.kind === 'soldOut';
  const customersOnly = isOffSaleToCustomersOnly(entry.availability);
  const tone = out ? 'off' : (entry.tone ?? categoryTone(category ?? { name: entry.name }, Math.max(0, categoryIndex)));
  const byApi = priceSetByApi(history.data);
  const multi = entry.variants.length > 1;
  const remaining = entry.availability.kind === 'limited' ? entry.availability.remaining : 0;
  const draftLeft = left ?? remaining;

  /** Asks, then applies a patch, then flashes what changed. Answers whether it went ahead. */
  const apply = async (
    question: { readonly title: string; readonly message: string; readonly yes: string },
    patch: MenuEntryPatch,
    done: string,
  ): Promise<boolean> => {
    const guard = await guardChange({
      title: question.title,
      message: question.message,
      confirmLabel: question.yes,
      action: 'menu.edit',
      eventId,
      targetId: entry.id,
    });
    if (guard === null) return false;
    update.mutate(
      { eventId, entryId: entry.id, patch, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: done });
        },
      },
    );
    return true;
  };

  /**
   * Stops the sale with a reason (optional, customers see it): to everyone, or to customers only, while members keep
   * selling it (domain.md › Menu entry › Availability).
   */
  const stop = (audience: 'everyone' | 'customers', text: string | undefined): void => {
    const trimmed = text?.trim() ?? '';
    const why = trimmed === '' ? {} : { reason: trimmed };
    haptics.warning();
    const asked = apply(
      audience === 'customers'
        ? { title: m.menu.stopCustomersAsk(entry.name), message: m.menu.stopCustomersDetail, yes: m.menu.yesChange }
        : { title: m.menu.stopEveryoneAsk(entry.name), message: m.menu.stopEveryoneDetail, yes: m.menu.yesChange },
      {
        availability:
          audience === 'customers'
            ? { kind: 'unavailable', ...why, audience: 'customers' }
            : { kind: 'unavailable', ...why },
      },
      m.menu.savedAvailability,
    );
    // The reason is kept if the manager says no, to try again.
    void asked.then((went) => {
      if (went) setReason('');
    });
  };

  const pickAvailability = (kind: 'available' | 'soldOut' | 'limited'): void => {
    if (kind === entry.availability.kind) return;
    if (kind === 'available') {
      void apply(
        { title: m.menu.availableAsk(entry.name), message: m.menu.availableDetail, yes: m.menu.yesChange },
        { availability: { kind: 'available' } },
        m.menu.savedAvailability,
      );
    } else if (kind === 'soldOut') {
      haptics.warning();
      void apply(
        { title: m.menu.soldOutAsk(entry.name), message: m.menu.soldOutDetail, yes: m.menu.yesChange },
        { availability: { kind: 'soldOut' } },
        m.menu.savedAvailability,
      );
    } else {
      const n = remaining > 0 ? remaining : 20;
      void apply(
        { title: m.menu.limitedAsk(entry.name, n), message: m.menu.limitedDetail, yes: m.menu.yesChange },
        { availability: { kind: 'limited', remaining: n } },
        m.menu.savedAvailability,
      );
    }
    setLeft(undefined);
  };

  const continuePrice = async ({ to, label }: PriceResult): Promise<void> => {
    const current = edit;
    if (current === undefined) return;
    setEdit(undefined);
    const sign = (amount: Cents) => (current.delta && amount >= 0 ? `+${formatEur(amount)}` : formatEur(amount));
    const repriced = to !== current.from;
    const title = current.delta
      ? m.menu.deltaAsk(current.what, sign(current.from), sign(to))
      : !repriced && label !== undefined
        ? m.menu.labelAsk(current.what, label)
        : label !== undefined
          ? m.menu.priceAndLabelAsk(current.what, sign(current.from), sign(to), label)
          : current.override
            ? m.menu.overridePriceAsk(current.what, sign(current.from), sign(to))
            : m.menu.priceAsk(current.what, sign(current.from), sign(to));
    // The label goes in the same PATCH as the price (ADR 0013): nobody sees a new price with an old label.
    const prices: MenuEntryPatch['prices'] =
      current.target.kind === 'variant'
        ? { variants: [{ variantId: current.target.id, priceCents: to }] }
        : { options: [{ optionId: current.target.id, priceDeltaCents: to }] };
    const patch: MenuEntryPatch = { prices, ...(label === undefined ? {} : { priceLabel: label }) };
    const done = repriced || label === undefined ? m.menu.savedPrice(sign(to)) : m.menu.savedLabel(label);
    await apply({ title, message: m.menu.priceDetail, yes: m.menu.yesChange }, patch, done);
  };

  // The manual list only: an option out of stock isn't sold out by hand, and sending it would keep it out later.
  const optionsOut = manualSoldOutOptionIds(entry);

  return (
    <Animated.View entering={fade.entering} style={{ gap: 16 }}>
      {/* The hero card */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          minHeight: 136,
          paddingVertical: 14,
          paddingLeft: 18,
          paddingRight: 10,
          borderRadius: theme.radii.card,
          backgroundColor: cardColor(colors, tone),
          boxShadow: boxShadow(theme.shadows.card),
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 6, alignItems: 'flex-start' }}>
          <Text variant="label" tone="secondary">
            {category?.name ?? ''}
          </Text>
          <Text variant="title" size={34} numberOfLines={2}>
            {entry.name}
          </Text>
          {entry.alcohol ? <AgeSign size={34} /> : null}
        </View>
        <Sticker source={entrySticker(entry)} size={116} dimmed={out} />
      </View>

      {/* Prices */}
      <SectionTitle title={m.menu.prices} />
      {byApi && !entry.optionGroups.some((group) => group.options.length > 0) ? (
        <View style={{ gap: 12, padding: 16, borderRadius: 24, backgroundColor: colors.infoBg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph name="refresh" color={colors.infoText} size={24} />
            <Text variant="bodyStrong" size={16} style={{ flex: 1 }}>
              {m.menu.quinaBox(formatEur(entry.variants[0]?.priceCents ?? cents(0)))}
            </Text>
          </View>
          {entry.priceLabel === undefined ? null : <PriceLabelPill label={entry.priceLabel} />}
          <Button
            label={m.menu.override}
            size="sm"
            onPress={() => {
              const variant = entry.variants[0];
              if (variant === undefined) return;
              setEdit({
                what: entry.name,
                from: variant.priceCents,
                delta: false,
                override: true,
                label: { current: entry.priceLabel },
                target: { kind: 'variant', id: variant.id },
              });
            }}
          />
        </View>
      ) : (
        <Card padding={16} style={{ paddingVertical: 4 }}>
          {entry.priceLabel === undefined ? null : (
            <View style={{ paddingTop: 12, alignItems: 'flex-start' }}>
              <PriceLabelPill label={entry.priceLabel} />
            </View>
          )}
          {entry.variants.map((variant, index) => (
            <View key={variant.id}>
              <PriceRow
                label={multi ? variant.name : m.menu.price}
                price={formatEur(variant.priceCents)}
                sticker={variant.illustration}
                membersOnly={entry.customerVisible && !isCustomerVisible(variant)}
                accessibilityLabel={m.menu.changePriceOf(multi ? variant.name : entry.name)}
                onChange={() => {
                  setEdit({
                    what: multi ? `${entry.name} · ${variant.name}` : entry.name,
                    from: variant.priceCents,
                    delta: false,
                    override: byApi,
                    label: { current: entry.priceLabel },
                    target: { kind: 'variant', id: variant.id },
                  });
                }}
              />
              {index < entry.variants.length - 1 ? <Divider /> : null}
            </View>
          ))}
        </Card>
      )}
      {entry.optionGroups.map((group) => (
        <View key={group.id} style={{ gap: 8 }}>
          <SectionTitle title={group.name} aside={m.menu.optionDeltas} />
          <Card padding={16} style={{ paddingVertical: 4 }}>
            {group.options.map((option, index) => (
              <View key={option.id}>
                <PriceRow
                  label={option.name}
                  price={`${option.priceDeltaCents >= 0 ? '+' : ''}${formatEur(option.priceDeltaCents)}`}
                  sticker={option.illustration}
                  membersOnly={entry.customerVisible && !isCustomerVisible(option)}
                  accessibilityLabel={m.menu.changeDeltaOf(option.name)}
                  onChange={() => {
                    setEdit({
                      what: option.name,
                      from: option.priceDeltaCents,
                      delta: true,
                      override: false,
                      target: { kind: 'option', id: option.id },
                    });
                  }}
                />
                {index < group.options.length - 1 ? <Divider /> : null}
              </View>
            ))}
          </Card>
        </View>
      ))}
      {entry.combinations.length > 0 ? (
        <View style={{ gap: 8 }}>
          <SectionTitle title={m.menu.combinations} aside={m.menu.combinationsSub} />
          <Card padding={16} style={{ paddingVertical: 4 }}>
            {entry.combinations.map((combination, index) => {
              const variant = entry.variants.find((candidate) => candidate.id === combination.variantId);
              const options = entry.optionGroups
                .flatMap((group) => group.options)
                .filter((option) => combination.optionIds.includes(option.id));
              const price =
                (variant?.priceCents ?? entry.variants[0]?.priceCents ?? 0) +
                options.reduce((sum, option) => sum + option.priceDeltaCents, 0);
              const label = [variant?.name, ...options.map((option) => option.name)]
                .filter((part) => part !== undefined)
                .join(' + ');
              return (
                <View key={combination.id}>
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 8 }}
                  >
                    <Sticker
                      source={entrySticker(entry, {
                        ...(variant === undefined ? {} : { variantId: variant.id }),
                        optionIds: combination.optionIds,
                      })}
                      size={42}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text variant="bodyStrong">{label}</Text>
                      <Text variant="caption">{m.menu.combinationNote}</Text>
                    </View>
                    <Text variant="amount" size={21}>
                      {formatEur(cents(price))}
                    </Text>
                  </View>
                  {index < entry.combinations.length - 1 ? <Divider /> : null}
                </View>
              );
            })}
          </Card>
        </View>
      ) : null}

      {/* Stock: where each variant and option takes from */}
      <StockLinks
        entry={entry}
        items={stockItems}
        onEdit={setLinking}
        onOpenStock={() => {
          router.push({ pathname: '/[eventId]/manage/stock', params: { eventId } });
        }}
      />

      {/* Price history */}
      <SectionTitle title={m.menu.history} aside={m.menu.historySub} />
      <Card padding={16} style={{ paddingVertical: 2 }}>
        {history.data === undefined ? (
          <Skeleton height={40} style={{ marginVertical: 10 }} />
        ) : history.data.length === 0 ? (
          <Text variant="bodyStrong" tone="secondary" style={{ paddingVertical: 12 }}>
            {m.menu.historyEmpty}
          </Text>
        ) : (
          history.data.map((change, index, all) => (
            <View key={change.id}>
              <Text variant="body" size={14} style={{ paddingVertical: 11 }}>
                {historyLine(entry, change, roster)}
              </Text>
              {index < all.length - 1 ? <Divider /> : null}
            </View>
          ))
        )}
      </Card>

      {/* Availability */}
      <SectionTitle title={m.menu.availability} />
      {entry.availability.kind === 'unavailable' ? (
        <Animated.View
          entering={fade.entering}
          style={{ gap: 12, padding: 16, borderRadius: 24, backgroundColor: colors.infoBg }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph name="clock" color={colors.infoText} size={24} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" size={16}>
                {customersOnly
                  ? m.menu.customersOff(entry.availability.reason)
                  : m.menu.unavailableBox(entry.availability.reason)}
              </Text>
              <Text variant="sub">{customersOnly ? m.menu.customersBoxDetail : m.menu.unavailableBoxDetail}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button
              label={m.menu.reopen}
              size="sm"
              onPress={() => {
                void apply(
                  { title: m.menu.overrideAsk(entry.name), message: m.menu.overrideDetail, yes: m.menu.yesChange },
                  { availability: { kind: 'available' } },
                  m.menu.savedAvailability,
                );
              }}
            />
            <Button
              label={customersOnly ? m.menu.toEveryone : m.menu.toCustomers}
              size="sm"
              variant="soft"
              onPress={() => {
                stop(
                  customersOnly ? 'everyone' : 'customers',
                  entry.availability.kind === 'unavailable' ? entry.availability.reason : undefined,
                );
              }}
            />
          </View>
        </Animated.View>
      ) : (
        <>
          <SegmentedControl
            accessibilityLabel={m.menu.availability}
            value={entry.availability.kind}
            onChange={pickAvailability}
            segments={[
              { value: 'available', label: m.menu.available },
              { value: 'soldOut', label: m.menu.soldOut },
              { value: 'limited', label: m.menu.limited },
            ]}
          />
          <Card padding={16} style={{ gap: 12 }}>
            <View style={{ gap: 2 }}>
              <Text variant="lead" size={16}>
                {m.menu.stop}
              </Text>
              <Text variant="sub">{m.menu.stopHint}</Text>
            </View>
            <TextField
              label={m.menu.stopReason}
              hint={m.menu.stopReasonHint}
              placeholder={m.menu.stopReasonPlaceholder}
              value={reason}
              onChangeText={setReason}
              maxLength={40}
              returnKeyType="done"
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button
                label={m.menu.stopEveryone}
                size="sm"
                variant="soft"
                onPress={() => {
                  stop('everyone', reason);
                }}
              />
              <Button
                label={m.menu.stopCustomers}
                size="sm"
                variant="soft"
                onPress={() => {
                  stop('customers', reason);
                }}
              />
            </View>
          </Card>
        </>
      )}
      {entry.availability.kind === 'limited' ? (
        <>
          <Card
            padding={12}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              paddingLeft: 16,
            }}
          >
            <View style={{ gap: 2, flex: 1 }}>
              <Text variant="lead" size={16}>
                {m.menu.leftLabel}
              </Text>
              <Text variant="sub">{m.menu.leftHint}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconButton
                glyph="minus"
                size={48}
                accessibilityLabel={m.menu.oneLess}
                onPress={() => {
                  setLeft(Math.max(0, draftLeft - 1));
                }}
              />
              <Text
                variant="amount"
                size={34}
                style={{ minWidth: 40, textAlign: 'center' }}
                accessibilityLiveRegion="polite"
              >
                {String(draftLeft)}
              </Text>
              <IconButton
                glyph="plus"
                size={48}
                accessibilityLabel={m.menu.oneMore}
                onPress={() => {
                  setLeft(draftLeft + 1);
                }}
              />
            </View>
          </Card>
          {draftLeft === remaining ? null : (
            <Button
              label={m.menu.saveLeft(draftLeft)}
              variant="primary"
              onPress={() => {
                void apply(
                  {
                    title: m.menu.leftAsk(entry.name, draftLeft),
                    message: m.menu.leftDetail(remaining),
                    yes: m.menu.yesSave,
                  },
                  { availability: { kind: 'limited', remaining: draftLeft } },
                  m.menu.savedLeft(draftLeft),
                ).then(() => {
                  setLeft(undefined);
                });
              }}
            />
          )}
        </>
      ) : null}

      {/* Sold-out options */}
      {entry.optionGroups.some((group) => group.options.length > 0) ? (
        <>
          <SectionTitle title={m.menu.optionsOut} />
          <Card padding={16} style={{ paddingVertical: 2 }}>
            {entry.optionGroups
              .flatMap((group) => group.options)
              .map((option, index, all) => (
                <View key={option.id}>
                  <SwitchRow
                    label={m.menu.optionOut(option.name)}
                    value={optionsOut.includes(option.id)}
                    {...(option.soldOutCause === 'stock' ? { hint: m.stock.link.stockOut } : {})}
                    showWord
                    leading={
                      option.illustration === undefined ? undefined : (
                        <Sticker source={option.illustration} size={42} dimmed={option.soldOut} />
                      )
                    }
                    onChange={(soldOut) => {
                      const next = soldOut ? [...optionsOut, option.id] : optionsOut.filter((id) => id !== option.id);
                      if (soldOut) haptics.warning();
                      void apply(
                        soldOut
                          ? {
                              title: m.menu.optionOutAsk(option.name),
                              message: m.menu.optionOutDetail(entry.name),
                              yes: m.menu.yesChange,
                            }
                          : {
                              title: m.menu.optionBackAsk(option.name),
                              message: m.menu.optionBackDetail(entry.name),
                              yes: m.menu.yesChange,
                            },
                        { soldOutOptionIds: next },
                        m.menu.savedOption(option.name, soldOut),
                      );
                    }}
                  />
                  {index < all.length - 1 ? <Divider /> : null}
                </View>
              ))}
          </Card>
        </>
      ) : null}

      {/* Station, visibility, VAT */}
      <Card padding={16} style={{ gap: 12 }}>
        <View style={{ gap: 8 }}>
          <View>
            <Text variant="bodyStrong">{m.menu.station}</Text>
            <Text variant="sub">{m.menu.stationHint}</Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {stations.map((station) => (
              <Chip
                key={station.id}
                variant="soft"
                label={station.name}
                selected={station.id === entry.stationId}
                onPress={() => {
                  if (station.id === entry.stationId) return;
                  void apply(
                    {
                      title: m.menu.stationAsk(entry.name, station.name),
                      message: m.menu.stationDetail,
                      yes: m.menu.yesChange,
                    },
                    { stationId: station.id satisfies StationId },
                    m.menu.savedStation(station.name),
                  );
                }}
              />
            ))}
          </View>
        </View>
        <Divider />
        <SwitchRow
          label={m.menu.visible}
          hint={entry.customerVisible ? m.menu.visibleOn : m.menu.visibleOff}
          value={entry.customerVisible}
          showWord
          onChange={(visible) => {
            void apply(
              visible
                ? { title: m.menu.showAsk(entry.name), message: m.menu.showDetail, yes: m.menu.yesChange }
                : { title: m.menu.hideAsk(entry.name), message: m.menu.hideDetail, yes: m.menu.yesChange },
              { customerVisible: visible },
              m.menu.savedVisible(visible),
            );
          }}
        />
        <Divider />
        <View style={{ gap: 8 }}>
          <View>
            <Text variant="bodyStrong">{m.menu.vat}</Text>
            <Text variant="sub">{m.menu.vatHint}</Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {VAT_RATES.map((rate) => (
              <Chip
                key={rate}
                variant="soft"
                label={m.menu.vatRate(rate)}
                selected={entry.vatRate === rate}
                onPress={() => {
                  if (entry.vatRate === rate) return;
                  void apply(
                    {
                      title: m.menu.vatAsk(entry.name, m.menu.vatRate(rate)),
                      message: m.menu.vatDetail,
                      yes: m.menu.yesChange,
                    },
                    { vatRate: vatRate(rate) },
                    m.menu.savedVat,
                  );
                }}
              />
            ))}
          </View>
        </View>
      </Card>

      {out ? <Banner tone="warn" glyph="warning" title={m.menu.soldOut} detail={m.menu.soldOutDetail} /> : null}

      <Button
        label={m.menu.remove}
        variant="danger"
        icon="trash"
        loading={remove.isPending}
        onPress={() => {
          void (async () => {
            const guard = await guardChange({
              title: m.menu.removeAsk(entry.name),
              message: m.menu.removeDetail,
              confirmLabel: m.menu.removeYes,
              tone: 'danger',
              action: 'menu.edit',
              eventId,
              targetId: entry.id,
            });
            if (guard === null) return;
            remove.mutate({ eventId, entryId: entry.id, ...guard });
            toast.show({ message: m.menu.removed(entry.name) });
            router.back();
          })();
        }}
      />

      <StockLinkSheet
        edit={linking}
        items={stockItems ?? []}
        onClose={() => {
          setLinking(undefined);
        }}
        onSave={(patch, question, done) => {
          setLinking(undefined);
          void apply(question, patch, done);
        }}
      />
      <PriceSheet
        edit={edit}
        onClose={() => {
          setEdit(undefined);
        }}
        onContinue={(to) => {
          void continuePrice(to);
        }}
      />
    </Animated.View>
  );
}

type Target =
  | { readonly kind: 'variant'; readonly id: MenuEntry['variants'][number]['id'] }
  | { readonly kind: 'option'; readonly id: MenuEntry['optionGroups'][number]['options'][number]['id'] };

function PriceRow({
  label,
  price,
  sticker,
  membersOnly = false,
  accessibilityLabel,
  onChange,
}: {
  readonly label: string;
  readonly price: string;
  readonly sticker: { readonly url: string } | undefined;
  /** Customers never see it (ADR 0019): «Només membres» under the row. Set in the catalog. */
  readonly membersOnly?: boolean;
  readonly accessibilityLabel: string;
  readonly onChange: () => void;
}): ReactNode {
  return (
    <View style={{ minHeight: 60, paddingVertical: 8, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {sticker === undefined ? null : <Sticker source={sticker} size={42} />}
        <Text variant="bodyStrong" style={{ flex: 1 }}>
          {label}
        </Text>
        <Text variant="amount" size={21}>
          {price}
        </Text>
        <Chip variant="soft" label={m.menu.change} accessibilityLabel={accessibilityLabel} onPress={onChange} />
      </View>
      {/* Its own line, under the name: the price and «Canviar» leave the name little room. */}
      {membersOnly ? <MembersOnlyPill style={{ marginLeft: sticker === undefined ? 0 : 52 }} /> : null}
    </View>
  );
}

/** «Cervesa 2,50 € · des de 17:02 · Júlia», «Red Bull +1,00 € · des de 21:48 · la Quina». */
function historyLine(
  entry: MenuEntry,
  change: PriceChange,
  roster: readonly { readonly id: string; readonly shortName: string }[],
): string {
  const target =
    change.target.kind === 'variant'
      ? entry.variants.length > 1
        ? (entry.variants.find((variant) => change.target.kind === 'variant' && variant.id === change.target.variantId)
            ?.name ?? '')
        : ''
      : (entry.optionGroups
          .flatMap((group) => group.options)
          .find((option) => change.target.kind === 'option' && option.id === change.target.optionId)?.name ?? '');
  const price =
    change.target.kind === 'option' && change.afterCents >= 0
      ? `+${formatEur(change.afterCents)}`
      : formatEur(change.afterCents);
  const who =
    change.by.kind === 'apiClient'
      ? m.menu.byQuina
      : (roster.find((member) => change.by.kind === 'member' && member.id === change.by.memberId)?.shortName ?? '—');
  return m.menu.historyLine(target, price, when(change.at), who);
}
