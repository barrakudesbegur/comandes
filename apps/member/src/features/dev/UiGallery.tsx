import { useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg from 'react-native-svg';

import {
  cents,
  formatEur,
  LANDMARK_ICONS,
  type OrderStatus,
  type PaymentProvider,
  type PaymentState,
} from '@comandes/domain';

import { ICON_KEYS } from '@/art/icons';
import { ILLUSTRATION_KEYS, type IllustrationKey } from '@/art/illustrations';
import { OnlinePaymentsSetting } from '@/features/manage/payments/OnlinePaymentsScreen';
import { sounds } from '@/platform/sounds';
import { t } from '@/strings';
import { fontFamily, ThemeScope, useTheme, type CardTone } from '@/theme';
import {
  AgeSign,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  confirm,
  ConnectionBadge,
  Dialog,
  Divider,
  EmptyState,
  Glyph,
  GLYPH_NAMES,
  Icon,
  IconButton,
  Keypad,
  LandmarkGlyph,
  ListRow,
  MasonryList,
  OrderStatusPill,
  PaymentPill,
  Pill,
  PinPad,
  ScreenBackButton,
  SearchField,
  SegmentedControl,
  Sheet,
  Skeleton,
  SkeletonCard,
  footButton,
  SetupWizard,
  Stepper,
  Sticker,
  SuccessCheck,
  SvgLandmark,
  SwitchRow,
  TabBar,
  Tag,
  Text,
  TextField,
  textVariants,
  toast,
  useMoneyEntry,
  type ButtonVariant,
  type PillTone,
  type TextVariant,
} from '@/ui';

import locationArt from '../../../assets/setup/location.svg';

/**
 * Every component, in light and dark side by side (stacked on a phone): the reference W6–W9 build screens from, and
 * where a change to a component is checked in both themes. Dev builds only (`/dev/ui`).
 */
function Section({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <View style={{ gap: 10 }}>
      <Text variant="section">{title}</Text>
      {children}
    </View>
  );
}

function Row({ children, wrap = true }: { readonly children: ReactNode; readonly wrap?: boolean }): ReactNode {
  return (
    <View style={{ flexDirection: 'row', flexWrap: wrap ? 'wrap' : 'nowrap', gap: 8, alignItems: 'center' }}>
      {children}
    </View>
  );
}

const TEXT_VARIANTS: readonly TextVariant[] = Object.keys(textVariants).filter((name): name is TextVariant =>
  Object.hasOwn(textVariants, name),
);
const buttonVariants: readonly ButtonVariant[] = ['primary', 'ok', 'plain', 'soft', 'tint', 'danger'];
const tones: readonly CardTone[] = ['drink', 'beer', 'mix', 'food', 'card', 'off'];
const pillTones: readonly PillTone[] = [
  'neutral',
  'info',
  'ok',
  'warn',
  'bad',
  'okStrong',
  'count',
  'pickup',
  'table',
  'place',
  'now',
];
const statuses: readonly OrderStatus[] = ['placed', 'ready', 'handedOver', 'cancelled'];
const paymentStates: readonly PaymentState[] = ['nothingDue', 'unpaid', 'partlyPaid', 'paid'];

const sampleTickets: readonly { readonly id: string; readonly lines: number; readonly number: number }[] = [
  { id: 'a', lines: 3, number: 31 },
  { id: 'b', lines: 1, number: 32 },
  { id: 'c', lines: 2, number: 33 },
  { id: 'd', lines: 4, number: 34 },
  { id: 'e', lines: 1, number: 35 },
  { id: 'f', lines: 2, number: 36 },
];

function ProductCard({
  name,
  price,
  tone,
  sticker,
}: {
  readonly name: string;
  readonly price: number;
  readonly tone: CardTone;
  readonly sticker: IllustrationKey;
}): ReactNode {
  const off = tone === 'off';
  return (
    <Card
      tone={tone}
      onPress={() => undefined}
      accessibilityLabel={name}
      style={{ width: 160, height: 168, padding: 14, paddingBottom: 11, justifyContent: 'flex-end' }}
    >
      <View style={{ position: 'absolute', top: 12, left: 11, gap: 5, zIndex: 1 }}>
        {off ? <Tag label="Esgotat" off /> : <AgeSign size={26} />}
        {off ? null : <Tag label="tria" ink="info" tilt="right" />}
      </View>
      <Sticker source={sticker} size={104} dimmed={off} style={{ position: 'absolute', top: 8, right: 8 }} />
      <Text variant="name" numberOfLines={1} tone={off ? 'secondary' : 'default'}>
        {name}
      </Text>
      <Text variant="amount" strike={off} tone={off ? 'secondary' : 'default'}>
        {formatEur(cents(price))}
      </Text>
    </Card>
  );
}

function Column(): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const money = useMoneyEntry();
  const [segment, setSegment] = useState<'a' | 'b' | 'c'>('a');
  const [chip, setChip] = useState(1);
  const [quantity, setQuantity] = useState(1);
  const [visible, setVisible] = useState(true);
  const [provider, setProvider] = useState<PaymentProvider>('redsys');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [pinError, setPinError] = useState<string | undefined>();
  const [success, setSuccess] = useState(0);
  const [loading, setLoading] = useState(false);

  return (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: colors.bg, padding: 16, gap: 28, borderRadius: 24 }}>
      <Text variant="title">{theme.name === 'dark' ? t.dev.dark : t.dev.light}</Text>

      <Section title="Text">
        {TEXT_VARIANTS.map((variant) => (
          <Text key={variant} variant={variant}>
            {variant} ·{' '}
            {variant === 'amount' ? formatEur(cents(750)) : variant === 'number' ? '37' : 'Comanda de la taula 🌵'}
          </Text>
        ))}
      </Section>

      <Section title="Button">
        {buttonVariants.map((variant) => (
          <Button key={variant} label={`${variant} · Cobrar`} variant={variant} icon="cash" />
        ))}
        <Row>
          <Button label="sm" size="sm" variant="primary" />
          <Button label="md" size="md" variant="primary" />
          <Button label="lg" size="lg" variant="primary" />
        </Row>
        <Button
          label="Cobrar"
          variant="primary"
          size="lg"
          trailing={
            <Text variant="amount" size={22} color={colors.onPrimary}>
              {formatEur(cents(1250))}
            </Text>
          }
          loading={loading}
          onPress={() => {
            setLoading(true);
            setTimeout(() => {
              setLoading(false);
            }, 1200);
          }}
        />
        <Button label="Desactivat" variant="ok" disabled />
      </Section>

      <Section title="IconButton">
        <Row>
          <IconButton glyph="close" accessibilityLabel="Tancar" />
          <IconButton glyph="plus" variant="plain" accessibilityLabel="Més" size={48} />
          <IconButton glyph="check" variant="primary" accessibilityLabel="Fet" size={56} />
          <IconButton glyph="undo" variant="tint" accessibilityLabel="Desfer" />
        </Row>
      </Section>

      <Section title="Glyph">
        <Row>
          {GLYPH_NAMES.map((name) => (
            <Glyph key={name} name={name} color={colors.text} />
          ))}
        </Row>
      </Section>

      <Section title="Landmarks (maps)">
        <Row>
          {LANDMARK_ICONS.map((icon) => (
            <LandmarkGlyph key={icon} icon={icon} size={24} color={colors.text} opacity={1} />
          ))}
        </Row>
        <Svg width={300} height={110} aria-hidden>
          <SvgLandmark
            landmark={{ label: 'Escenari', x: 150, y: 26, width: 280, height: 40, icon: 'stage' }}
            metrics={{ fontSize: 15, height: 44, iconSize: 20, gap: 6, padding: 12 }}
            fill={colors.surface}
            stroke={colors.line}
            strokeWidth={2}
            ink={colors.text}
            fontFamily={fontFamily('body', 800)}
          />
          <SvgLandmark
            landmark={{ label: 'Premis', x: 150, y: 82, icon: 'prizes' }}
            metrics={{ fontSize: 15, height: 44, iconSize: 20, gap: 6, padding: 12 }}
            fill={colors.surface}
            stroke={colors.line}
            strokeWidth={2}
            ink={colors.text}
            fontFamily={fontFamily('body', 800)}
          />
        </Svg>
      </Section>

      <Section title="Card">
        <Row>
          <ProductCard name="Cervesa" price={250} tone="beer" sticker="product-cervesa" />
          <ProductCard name="Crispetes" price={100} tone="off" sticker="product-crispetes" />
        </Row>
        <Row>
          {tones.map((tone) => (
            <Card key={tone} tone={tone} padding={14} style={{ width: 92 }}>
              <Text variant="label" tone="default">
                {tone}
              </Text>
            </Card>
          ))}
        </Row>
        <Card padding={16} selected>
          <Text>Seleccionada</Text>
        </Card>
        <Card variant="well" padding={14} style={{ alignItems: 'center' }}>
          <Text variant="label">{t.amounts.toCharge}</Text>
          <Text variant="amount" size={48}>
            {formatEur(cents(1250))}
          </Text>
        </Card>
      </Section>

      <Section title="Chip">
        <Row>
          {['Tot', 'Refrescs', 'Cerveses'].map((label, index) => (
            <Chip
              key={label}
              label={label}
              selected={chip === index}
              onPress={() => {
                setChip(index);
              }}
              {...(index === 0
                ? {}
                : {
                    icon: { name: index === 1 ? 'icon-refresc' : 'icon-cervesa', tone: index === 1 ? 'drink' : 'beer' },
                  })}
            />
          ))}
        </Row>
        <Row>
          <Chip label="Coca-Cola" variant="soft" sticker={{ kind: 'bundled', key: 'variant-refresc-coca-cola' }} />
          <Chip label="Tònica" variant="soft" selected />
          <Chip label="Menú" glyph="back" />
          <Chip label="1 × Cervesa, 1 × Patates xips" variant="soft" font="text" />
        </Row>
      </Section>

      <Section title="Pill, Tag, Badge">
        <Row>
          {pillTones.map((tone) => (
            <Pill key={tone} label={tone} tone={tone} />
          ))}
        </Row>
        <Row>
          {statuses.map((status) => (
            <OrderStatusPill key={status} status={status} />
          ))}
          <OrderStatusPill status="ready" takenBy="Marc" />
        </Row>
        <Row>
          {paymentStates.map((state) => (
            <PaymentPill key={state} state={state} owed={cents(650)} />
          ))}
          <PaymentPill state="paid" owed={cents(0)} refunded />
        </Row>
        <Row>
          <AgeSign size={26} />
          <AgeSign size={22} tilt="none" />
          <AgeSign size={34} tilt="right" />
          <Tag label="Queden 8" ink="warn" tilt="right" />
          <Tag label="Quina 3" ink="card" />
          <Tag label="Esgotat" off />
          <Badge count={4} />
          <Badge count={128} />
        </Row>
        <Row>
          <ConnectionBadge />
        </Row>
      </Section>

      <Section title="Sticker">
        <Row>
          {ILLUSTRATION_KEYS.map((key) => (
            <Sticker key={key} source={key} size={64} />
          ))}
        </Row>
        <Row>
          <Sticker source="product-combinat" size={172} />
          <Sticker source="product-crispetes" size={64} dimmed />
          <Sticker
            source={{ url: 'https://example.invalid/illustrations/product-xarrup.svg' }}
            size={64}
            accessibilityLabel="Xarrup"
          />
          <Sticker source={undefined} size={64} />
        </Row>
      </Section>

      <Section title="Icon">
        <Row>
          {ICON_KEYS.map((key) => (
            <Icon key={key} name={key} size={32} />
          ))}
        </Row>
      </Section>

      <Section title="Avatar">
        <Row>
          {['Laia', 'Marc', 'Pau', 'Júlia', 'Arnau', 'Martina', 'Nil', 'Ona'].map((name) => (
            <Avatar key={name} name={name} seed={`mem_${name}`} size={44} />
          ))}
        </Row>
      </Section>

      <Section title="Banner">
        <Banner
          tone="info"
          icon={<AgeSign size={34} tilt="none" />}
          title={t.orders.askId}
          detail="Porta alcohol: 2 Estrelles i un Gintònic."
        />
        <Banner tone="warn" glyph="offline" title={t.connection.offlineBanner} detail={t.connection.pending(3)} />
        <Banner tone="warn" glyph="lock" title={t.errors.approvalRequired} />
        <Banner tone="bad" glyph="warning" title={t.errors.signIn} detail={t.errors.network} />
        <Banner tone="ok" glyph="check" title={t.pin.saved} />
      </Section>

      <Section title="Keypad">
        <Card padding={14} style={{ gap: 2 }}>
          <Text variant="label">Import</Text>
          <Text variant="amount" size={48}>
            {formatEur(money.cents)}
          </Text>
        </Card>
        <Keypad onKey={money.press} />
      </Section>

      <Section title="PinPad">
        <Card padding={16}>
          <PinPad
            size="compact"
            error={pinError}
            onComplete={(pin) => {
              setPinError(pin === '1234' ? undefined : t.errors.pinIncorrect(3));
            }}
          />
        </Card>
      </Section>

      <Section title="SegmentedControl, Stepper">
        <SegmentedControl
          accessibilityLabel={t.theme.title}
          value={segment}
          onChange={setSegment}
          segments={[
            { value: 'a', label: t.theme.system },
            { value: 'b', label: t.theme.light },
            { value: 'c', label: t.theme.dark },
          ]}
        />
        <Stepper value={quantity} onChange={setQuantity} accessibilityLabel="Quantitat" />
      </Section>

      <Section title="SetupWizard (Tap to Pay setup)">
        <View style={{ width: 300, height: 560, borderRadius: 24, overflow: 'hidden' }}>
          <SetupWizard
            step={{
              key: 'location',
              art: locationArt,
              title: 'La ubicació',
              body: "Stripe la necessita per cobrar amb targeta. Ara l'iPhone et demanarà permís.",
              action: { label: 'Continuar', onPress: () => undefined },
            }}
            index={1}
            count={4}
            progressLabel="Pas 2 de 4"
            button={footButton({ width: 300, height: 560 - 52 })}
          />
        </View>
      </Section>

      <Section title="SwitchRow (W9)">
        <Card padding={16} style={{ paddingVertical: 4 }}>
          <SwitchRow
            label="Visible per als clients"
            hint={visible ? 'El veuen a la seva app' : 'Ara només el veuen els membres'}
            value={visible}
            onChange={setVisible}
            showWord
          />
        </Card>
      </Section>

      <Section title="OnlinePaymentsSetting (Eines de responsable › Pagaments en línia)">
        <OnlinePaymentsSetting
          onlinePayments={{ provider, available: ['redsys', 'stripe', 'paycomet'] }}
          onPick={setProvider}
        />
        <OnlinePaymentsSetting
          onlinePayments={{ provider: 'stripe', available: ['stripe'] }}
          onPick={() => undefined}
        />
        <OnlinePaymentsSetting onlinePayments={{ provider: 'stripe', available: [] }} onPick={() => undefined} />
      </Section>

      <Section title="ListRow, Divider">
        <Card padding={16} style={{ paddingVertical: 4 }}>
          <ListRow
            title="Xifres"
            leading={<Glyph name="chart" color={colors.text2} />}
            onPress={() => undefined}
            divider
          />
          <ListRow
            title="Laia"
            subtitle="Responsable"
            leading={<Avatar name="Laia" seed="mem_Laia" size={40} />}
            trailing={<Pill label="Ara" tone="ok" />}
          />
        </Card>
        <Divider />
      </Section>

      <Section title="TextField, SearchField">
        <TextField label="Nom del client (opcional)" placeholder="Com el cridem?" />
        <TextField label="Per a què és?" error="Escriu-ho en poques paraules" />
        <SearchField value={search} onChangeText={setSearch} placeholder="Cercar al menú" />
      </Section>

      <Section title="EmptyState, Skeleton">
        <Card>
          <EmptyState title={t.empty.allDone} detail={t.empty.allDoneDetail} />
        </Card>
        <SkeletonCard lines={2} />
        <Skeleton height={56} radius={999} />
      </Section>

      <Section title="SuccessCheck">
        <View style={{ alignItems: 'center', gap: 8 }}>
          <SuccessCheck key={success} />
          <Button
            label="Un altre cop"
            variant="soft"
            size="sm"
            onPress={() => {
              setSuccess((value) => value + 1);
            }}
          />
        </View>
      </Section>

      <Section title="MasonryList">
        <View style={{ height: 360 }}>
          <MasonryList
            columns={3}
            gap={10}
            data={sampleTickets}
            keyExtractor={(item) => item.id}
            renderItem={(item) => (
              <Card padding={12} style={{ gap: 6 }}>
                <Text variant="number" size={32}>
                  {String(item.number)}
                </Text>
                {Array.from({ length: item.lines }, (_, index) => (
                  <View key={index} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <Sticker source="product-cervesa" size={28} shadow={false} />
                    <Text variant="bodyStrong">1 × Cervesa</Text>
                  </View>
                ))}
              </Card>
            )}
          />
        </View>
      </Section>

      <Section title="TabBar">
        <View style={{ height: 110, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.surface2 }}>
          <TabBar
            items={[
              {
                key: 'c',
                label: t.tabs.comandes,
                glyph: 'orders',
                focused: false,
                badge: 4,
                accessibilityLabel: t.tabs.comandes,
                onPress: () => undefined,
              },
              {
                key: 'n',
                label: t.tabs.nova,
                glyph: 'plusBold',
                focused: true,
                primary: true,
                accessibilityLabel: t.tabs.novaLabel,
                onPress: () => undefined,
              },
              {
                key: 'p',
                label: t.tabs.perPortar,
                glyph: 'deliver',
                focused: false,
                badge: 3,
                accessibilityLabel: t.tabs.perPortar,
                onPress: () => undefined,
              },
            ]}
          />
        </View>
      </Section>

      <Section title="Sheet, Dialog, Toast, Sounds">
        <Button
          label="Obrir un full"
          variant="plain"
          onPress={() => {
            setSheet(true);
          }}
        />
        <SteppedSheetDemo />
        <Button
          label="Confirmar"
          variant="plain"
          onPress={() => {
            setDialog(true);
          }}
        />
        <Button
          label="Confirmar (imperatiu)"
          variant="soft"
          onPress={() => {
            void confirm({
              title: 'Cancel·lar la comanda?',
              message: 'No es pot desfer.',
              tone: 'danger',
              confirmLabel: 'Cancel·lar',
            }).then((yes) => {
              toast.info(yes ? 'Cancel·lada' : "No s'ha cancel·lat");
            });
          }}
        />
        <Row>
          <Button
            label="Toast"
            size="sm"
            variant="soft"
            onPress={() => {
              toast.show({ message: 'Comanda 12 llesta' });
            }}
          />
          <Button
            label="Desfer"
            size="sm"
            variant="soft"
            onPress={() => {
              toast.show({
                message: 'Llest: 31',
                action: { label: t.common.undo, onPress: () => toast.info('Desfet') },
              });
            }}
          />
          <Button
            label="Error"
            size="sm"
            variant="soft"
            onPress={() => {
              toast.error(t.errors.generic);
            }}
          />
        </Row>
        <Row>
          <Button label="So: nova" size="sm" variant="tint" onPress={sounds.newTicket} />
          <Button label="So: llesta" size="sm" variant="tint" onPress={sounds.ready} />
        </Row>
        <Sheet
          open={sheet}
          onClose={() => {
            setSheet(false);
          }}
          title="Combinat"
          footer={
            <Button
              label={`Afegir · ${formatEur(cents(500))}`}
              variant="primary"
              onPress={() => {
                setSheet(false);
              }}
            />
          }
        >
          <Sticker source="combination-combinat-gin-tonica" size={172} style={{ alignSelf: 'center' }} />
          <Text variant="h">Quin?</Text>
          <Row>
            {['Gin', 'Rom', 'Vodka', 'Whisky'].map((label, index) => (
              <Chip key={label} label={label} variant="soft" selected={index === 0} />
            ))}
          </Row>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text variant="h">Quantitat</Text>
            <Stepper value={quantity} onChange={setQuantity} accessibilityLabel="Quantitat" />
          </View>
        </Sheet>
        <Dialog
          open={dialog}
          title="Tancar l'esdeveniment?"
          message="Les comandes que quedin es tancaran com a lliurades."
          confirmLabel="Tancar"
          onConfirm={() => {
            setDialog(false);
          }}
          onCancel={() => {
            setDialog(false);
          }}
        />
      </Section>
    </View>
  );
}

/**
 * A sheet with steps, to try them by hand: a long list (drag it from anywhere once it's scrolled to the top), a row of
 * chips that scrolls sideways, then a keypad one step in. Back goes one step back; closing past the first step asks,
 * and «Seguir» springs it back fully open, whatever closed it (a drag, the scrim, Android's back, Esc).
 */
function SteppedSheetDemo(): ReactNode {
  const [open, setOpen] = useState(false);
  const [depth, setDepth] = useState(0);
  const [entry, setEntry] = useState('');
  const close = async (): Promise<void> => {
    if (depth > 0 && !(await confirm({ title: 'Deixar-ho?', confirmLabel: 'Sí', cancelLabel: 'Seguir' }))) return;
    setOpen(false);
    setDepth(0);
  };
  return (
    <>
      <Button
        label="Obrir un full amb passos"
        variant="plain"
        onPress={() => {
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => void close()}
        title={depth === 0 ? 'Triar' : 'Import'}
        snapPoints={[0.6, 0.92]}
        step={{ key: String(depth), depth }}
        onBack={
          depth === 0
            ? undefined
            : () => {
                setDepth(0);
              }
        }
        backLabel="Triar"
        footer={
          depth === 0 ? undefined : (
            <Button label={`Cobrar ${entry === '' ? '0' : entry} €`} variant="primary" onPress={() => void close()} />
          )
        }
      >
        {depth === 0 ? (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {['Gin', 'Rom', 'Vodka', 'Whisky', 'Tequila', 'Vermut', 'Cava', 'Aigua'].map((label) => (
                <Chip key={label} label={label} variant="soft" />
              ))}
            </ScrollView>
            {Array.from({ length: 16 }, (_, index) => (
              <ListRow
                key={index}
                title={`Opció ${String(index + 1)}`}
                onPress={() => {
                  setDepth(1);
                }}
              />
            ))}
          </>
        ) : (
          <Keypad
            onKey={(key) => {
              setEntry((current) => (key === 'backspace' ? current.slice(0, -1) : `${current}${key}`));
            }}
          />
        )}
      </Sheet>
    </>
  );
}

export function UiGallery(): ReactNode {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const sideBySide = width >= 900;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface2 }}>
      <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
        <ScreenBackButton back={{ fallback: { href: '/', label: t.common.back } }} />
      </View>
      <ScrollView
        contentContainerStyle={{
          padding: 12,
          gap: 12,
          flexDirection: sideBySide ? 'row' : 'column',
          alignItems: 'flex-start',
        }}
      >
        <ThemeScope name="light">
          <Column />
        </ThemeScope>
        <ThemeScope name="dark">
          <Column />
        </ThemeScope>
      </ScrollView>
    </SafeAreaView>
  );
}
