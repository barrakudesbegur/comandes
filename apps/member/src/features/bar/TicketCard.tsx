import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { formatEur, lineNameFor, type Cents, type LineId, type StationId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { clockTime } from '@/features/orders/model';
import { haptics } from '@/platform/haptics';
import { fontFamily, useTheme } from '@/theme';
import { AgeSign, Button, Divider, Glyph, Pill, stateProps, Sticker, Text, type GlyphName, type PillTone } from '@/ui';

import { useNow } from './clock.ts';
import { ageLevel, ageMinutes, isNewTicket, type AgeLevel, type Handover, type StationTicket } from './model.ts';
import { allStruck } from './strikes.ts';
import { collectionMethod, tb } from './strings.ts';

/**
 * One station ticket (BarView › `.tk`): the big number, its age, the handover and the customer, the lines to tap
 * through, paid or not, and «Llest». Built to be read from a step away: a 52 px number, 17 px lines, a 60 px button.
 */
export interface TicketCardProps {
  readonly ticket: StationTicket;
  readonly struck: ReadonlySet<string>;
  readonly stationName: (stationId: StationId) => string;
  readonly memberName: (memberId: string) => string | undefined;
  readonly onToggleLine: (lineKey: string) => void;
  /** «Llest»: the whole ticket, or (with `lineIds`) only the lines struck through, the rest staying (ADR 0010). */
  readonly onReady: (ticket: StationTicket, lineIds?: readonly LineId[]) => void;
  /** Opens the order: charging, removing a line, cancelling, from any device. */
  readonly onOpen?: (ticket: StationTicket) => void;
  /** «Cobrar abans» on an unpaid order (ADR 0018): it leaves the queue until it's paid or let through. */
  readonly onPayFirst?: (ticket: StationTicket) => void;
}

/** What goes under a line's name: the other picks, then its price label. */
function extrasOf(line: StationTicket['lines'][number]): readonly string[] {
  return line.priceLabel === undefined ? line.otherPicks : [...line.otherPicks, line.priceLabel];
}

export function handoverPill(
  handover: Handover,
  waitingFor: string | undefined,
): { readonly label: string; readonly tone: PillTone; readonly glyph: GlyphName } {
  switch (handover.kind) {
    case 'pickup':
      // Where the customer said they'd be (ADR 0014): «Recollida · taula B3».
      return {
        label:
          handover.destination === undefined
            ? tb.ticket.pickup
            : tb.ticket.pickupAt(
                handover.destination.kind === 'table'
                  ? tb.ticket.atTable(handover.destination.tableLabel)
                  : handover.destination.place,
              ),
        tone: 'pickup',
        glyph: 'pickup',
      };
    case 'delivery':
      return handover.destination.kind === 'table'
        ? { label: tb.ticket.table(handover.destination.tableLabel), tone: 'table', glyph: 'table' }
        : { label: handover.destination.place, tone: 'place', glyph: 'pin' };
    case 'onTheSpot':
      return {
        label: waitingFor === undefined ? tb.ticket.onTheSpot : tb.ticket.waitingFor(waitingFor),
        tone: 'now',
        glyph: 'onTheSpot',
      };
  }
}

export function ticketLabel(number: number | undefined): string {
  return number === undefined ? tb.ticket.spotLabel : tb.ticket.orderLabel(number);
}

export function TicketCard({
  ticket,
  struck,
  stationName,
  memberName,
  onToggleLine,
  onReady,
  onOpen,
  onPayFirst,
}: TicketCardProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const now = useNow();
  const minutes = ageMinutes(ticket.since, now);
  const fresh = isNewTicket(ticket.since, now);
  const done = allStruck(
    struck,
    ticket.lines.map((line) => line.key),
  );
  // Some lines made, not all: they can go first (drinks first, the bikini later).
  const struckLines = ticket.lines.filter((line) => struck.has(line.key));
  const someStruck = struckLines.length > 0 && !done;
  const waitingFor = ticket.placedBy === undefined ? undefined : memberName(ticket.placedBy);
  const kind = handoverPill(ticket.handover, waitingFor);
  const label = ticketLabel(ticket.number);
  // Not on the spot: that member is at the counter, with the customer's money.
  const canPayFirst = onPayFirst !== undefined && ticket.owedCents > 0 && ticket.handover.kind !== 'onTheSpot';
  const ring = done ? `0px 0px 0px 3px ${colors.okStrong}, ` : '';
  return (
    <View
      style={{
        gap: 10,
        paddingTop: 14,
        paddingHorizontal: 16,
        paddingBottom: 16,
        borderRadius: theme.radii.card,
        backgroundColor: colors.surface,
        boxShadow: `${ring}${boxShadow(theme.shadows.card)}`,
        ...(fresh ? { outlineColor: colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 3 } : {}),
      }}
    >
      {/* The number, its age, the handover and the customer, read as one heading. */}
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={tb.ticket.aria(label, fresh, kind.label, ticket.customerName, minutes)}
        style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}
      >
        {/* The number never shrinks: «Nova» wraps under it rather than squeeze «36» to «3». */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 1 }}>
          <Text
            variant="number"
            size={ticket.number === undefined ? 40 : 52}
            style={{
              fontFamily: fontFamily('display', 800),
              lineHeight: ticket.number === undefined ? 44 : 50,
              flexShrink: 0,
            }}
            numberOfLines={1}
          >
            {ticket.number === undefined ? tb.ticket.onTheSpot : String(ticket.number)}
          </Text>
          {fresh ? <NewTag /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AgePill minutes={minutes} level={ageLevel(minutes)} />
          {onOpen === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tb.ticket.openAria(label)}
              hitSlop={6}
              onPress={() => {
                haptics.selection();
                onOpen(ticket);
              }}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.surface2 : 'transparent',
              })}
            >
              <Glyph name="chevronRight" color={colors.text2} size={22} />
            </Pressable>
          )}
        </View>
      </View>

      <View aria-hidden style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Pill label={kind.label} tone={kind.tone} glyph={kind.glyph} size="md" style={{ maxWidth: '100%' }} />
        {ticket.customerName === undefined ? null : (
          <Text variant="lead" size={16} numberOfLines={1} style={{ flexShrink: 1 }}>
            {ticket.customerName}
          </Text>
        )}
        {ticket.orderedAt === undefined ? null : (
          <Text variant="sub">{tb.ticket.orderedAt(clockTime(ticket.orderedAt))}</Text>
        )}
      </View>

      <View>
        <Divider />
        {ticket.lines.map((line) => {
          const isStruck = struck.has(line.key);
          return (
            <View key={line.key}>
              <Pressable
                accessibilityRole="checkbox"
                {...stateProps('checkbox', { checked: isStruck })}
                accessibilityLabel={tb.ticket.lineAria(line.title, extrasOf(line), line.note)}
                accessibilityHint={tb.ticket.lineHint}
                onPress={() => {
                  haptics.selection();
                  onToggleLine(line.key);
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 10,
                  minHeight: 52,
                  paddingVertical: 8,
                  paddingHorizontal: 4,
                  borderRadius: 12,
                  backgroundColor: pressed ? colors.surface2 : 'transparent',
                })}
              >
                <View style={{ width: 36, height: 36 }}>
                  <Sticker source={line.illustration} size={36} dimmed={isStruck} />
                  {isStruck ? (
                    <View
                      style={{
                        position: 'absolute',
                        right: -5,
                        bottom: -5,
                        width: 22,
                        height: 22,
                        borderRadius: 11,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.okStrong,
                        borderWidth: 2,
                        borderColor: colors.surface,
                      }}
                    >
                      <Glyph name="check" color={colors.onOkStrong} size={13} />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 3, paddingTop: 4, alignItems: 'flex-start' }}>
                  <Text
                    variant="lead"
                    size={17}
                    numberOfLines={1}
                    strike={isStruck}
                    color={isStruck ? colors.text3 : colors.text}
                    style={{ lineHeight: 22, alignSelf: 'stretch' }}
                  >
                    {line.quantity === 1 ? null : (
                      <Text variant="amount" size={20} color={isStruck ? colors.text3 : colors.text} strike={isStruck}>
                        {String(line.quantity)}
                      </Text>
                    )}
                    {line.quantity === 1 ? null : (
                      <Text variant="bodyStrong" size={16} color={isStruck ? colors.text3 : colors.text}>
                        {line.lineName.other === line.lineName.one ? ' × ' : ' '}
                      </Text>
                    )}
                    {lineNameFor(line.quantity, line.lineName)}
                  </Text>
                  {extrasOf(line).length === 0 ? null : (
                    <Text
                      variant="body"
                      size={14}
                      numberOfLines={2}
                      tone={isStruck ? 'tertiary' : 'secondary'}
                      strike={isStruck}
                    >
                      {tb.ticket.picks(extrasOf(line))}
                    </Text>
                  )}
                  {line.note === undefined ? null : <Pill label={tb.ticket.note(line.note)} tone="warn" size="md" />}
                </View>
              </Pressable>
              <Divider />
            </View>
          );
        })}
      </View>

      {canPayFirst ? (
        <PayFirstRow
          owedCents={ticket.owedCents}
          partly={ticket.paymentState === 'partlyPaid'}
          label={label}
          onPayFirst={() => {
            onPayFirst(ticket);
          }}
        />
      ) : (
        <View style={{ flexDirection: 'row' }}>
          <PaymentTag ticket={ticket} />
        </View>
      )}
      {ticket.dispatchable && ticket.toGive.length > 0 ? (
        <View style={{ gap: 6 }}>
          {ticket.toGive.map((line) => (
            <Text key={line.id} variant="lead" size={16} color={colors.primary}>
              {tb.sidebar.giveAria(line.title, line.otherPicks)}
            </Text>
          ))}
        </View>
      ) : null}
      {ticket.handover.kind === 'delivery' && ticket.owedCents > 0 ? (
        <Text variant="lead" size={17} color={colors.badText}>
          {collectionMethod(ticket)}
        </Text>
      ) : null}
      {ticket.dispatchable && ticket.alcohol ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AgeSign size={22} />
          <Text variant="bodyStrong" size={15}>
            {tb.ticket.ageCheck}
          </Text>
        </View>
      ) : null}
      {ticket.otherStations.length === 0 ? null : (
        <View style={{ flexDirection: 'row' }}>
          <Pill
            label={tb.ticket.alsoAt(ticket.otherStations.map((id) => stationName(id)).join(', '))}
            tone="neutral"
            size="md"
          />
        </View>
      )}

      {someStruck ? (
        <Button
          label={tb.ticket.readyStruck(struckLines.length)}
          variant="soft"
          haptic={false}
          accessibilityLabel={tb.ticket.readyStruckAria(label, struckLines.length)}
          onPress={() => {
            haptics.success();
            onReady(
              ticket,
              struckLines.map((line) => line.id),
            );
          }}
        />
      ) : null}
      <Button
        label={ticket.dispatchable ? tb.ticket.deliver : tb.ticket.ready}
        variant="ok"
        size="lg"
        icon="check"
        haptic={false}
        accessibilityLabel={ticket.dispatchable ? tb.ticket.deliverAria(label, kind.label) : tb.ticket.readyAria(label)}
        onPress={() => {
          haptics.success();
          onReady(ticket);
        }}
      />
    </View>
  );
}

/**
 * What an unpaid ticket owes and «Cobrar abans», as one row: the amount on the left, the action on the right
 * (ADR 0018). Its own two controls, each with its label, so screen readers hear the amount and the button apart.
 */
function PayFirstRow({
  owedCents,
  partly,
  label,
  onPayFirst,
}: {
  readonly owedCents: Cents;
  readonly partly: boolean;
  readonly label: string;
  readonly onPayFirst: () => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 48,
        padding: 4,
        paddingLeft: 12,
        borderRadius: theme.radii.pill,
        backgroundColor: colors.badBg,
      }}
    >
      {/* The red and the coins say it's unpaid; screen readers hear it in words. */}
      <View
        accessible
        accessibilityLabel={partly ? tb.ticket.missing(owedCents) : tb.ticket.notPaid(owedCents)}
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <Glyph name="cash" color={colors.badText} size={18} />
        <Text variant="amount" size={17} color={colors.badText} numberOfLines={1} style={{ flexShrink: 0 }}>
          {partly ? tb.ticket.missingShort(owedCents) : formatEur(owedCents)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tb.ticket.payFirstAria(label)}
        onPress={() => {
          haptics.selection();
          onPayFirst();
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: 12,
          borderRadius: theme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? colors.surface2 : colors.surface,
        })}
      >
        <Text variant="name" size={14} numberOfLines={1}>
          {tb.ticket.payFirst}
        </Text>
      </Pressable>
    </View>
  );
}

function PaymentTag({ ticket }: { readonly ticket: StationTicket }): ReactNode {
  switch (ticket.paymentState) {
    case 'paid':
      return <Pill label={tb.ticket.paid} tone="ok" glyph="check" size="md" />;
    case 'nothingDue':
      return <Pill label={tb.ticket.nothingDue} tone="ok" glyph="gift" size="md" />;
    case 'unpaid':
      return <Pill label={tb.ticket.unpaid(ticket.owedCents)} tone="bad" glyph="cash" size="md" />;
    case 'partlyPaid':
      return <Pill label={tb.ticket.partlyPaid(ticket.owedCents)} tone="bad" glyph="cash" size="md" />;
  }
}

function NewTag(): ReactNode {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 11,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: theme.colors.primary,
        boxShadow: boxShadow(theme.shadows.small),
        transform: [{ rotate: '-4deg' }],
      }}
    >
      <Text variant="label" size={13} color={theme.colors.onPrimary}>
        {tb.ticket.newTag}
      </Text>
    </View>
  );
}

/** The age timer (`.age`): green, then amber from 5 minutes, then red after 10. */
export function AgePill({ minutes, level }: { readonly minutes: number; readonly level: AgeLevel }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const palette = {
    ok: { background: colors.ageOk, foreground: colors.okText },
    // The amber stays light in both themes, so its ink is the dark one in both (BarView › --on-age-warn).
    warn: { background: colors.ageWarn, foreground: theme.name === 'dark' ? colors.bg : colors.text },
    late: { background: colors.ageLate, foreground: colors.onAgeLate },
  }[level];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 6,
        paddingLeft: 10,
        paddingRight: 12,
        borderRadius: 999,
        backgroundColor: palette.background,
      }}
    >
      <Glyph name={level === 'late' ? 'warning' : 'clock'} color={palette.foreground} size={16} />
      <Text variant="bodyStrong" size={16} color={palette.foreground} style={{ fontVariant: ['tabular-nums'] }}>
        {tb.ticket.age(minutes)}
      </Text>
    </View>
  );
}
