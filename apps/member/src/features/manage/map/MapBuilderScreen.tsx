import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { validateVenueMap, type EventId, type MemberId, type TableId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { queryClient, useOptimisticMutation } from '@/api';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Chip,
  confirm,
  Dialog,
  IconButton,
  initials,
  ListRow,
  PressableScale,
  ScreenBackButton,
  SegmentedControl,
  Sheet,
  Skeleton,
  Text,
  toast,
  type ScreenBack,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { assignmentsQuery, eventsQuery, knownMembersQuery, rosterQuery, venueMapQuery } from '../data/queries.ts';
import type { KnownMember, RosterMember } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { inviteToEvent, putAssignment, saveVenueMap } from '../mutations.ts';
import { invitationEmailProblem, MemberPicker } from '../people/MemberPicker.tsx';
import { m } from '../strings.ts';
import { AssignPanel } from './AssignPanel.tsx';
import {
  addArea,
  addLandmark,
  addTable,
  align,
  canRedo,
  canUndo,
  distribute,
  duplicate,
  fitView,
  hasRef,
  itemsInRect,
  moveItems,
  normalizeRotation,
  push,
  redo,
  removeItems,
  replacePresent,
  resizeLandmark,
  startHistory,
  toggleRef,
  toMap,
  undo,
  updateArea,
  updateLandmark,
  updateTable,
  zoomAt,
  type AlignEdge,
  type Draft,
  type History,
  type ItemRef,
  type Rect,
  type View as MapView,
} from './geometry.ts';
import { Inspector } from './Inspector.tsx';
import { MapCanvas, type TablePaint } from './MapCanvas.tsx';
import { memberColors } from './palette.ts';
import { forgetDraft, keepDraft, newIds, readDraft, toDraft } from './store.ts';

type Mode = 'edit' | 'assign';

const WIDE = 900;

/** The venue map builder and the assigned tables (screens.md › Venue map builder, Assigned tables; MapBuilder.dc.html). */
export function MapBuilderScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const params = useLocalSearchParams<{ mode?: string }>();
  const map = useQuery(venueMapQuery(eventId));
  const [mode, setMode] = useState<Mode>(params.mode === 'assign' ? 'assign' : 'edit');
  if (!access.allowed) {
    return (
      <ScreenFrame title={m.map.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
        <NotAllowed />
      </ScreenFrame>
    );
  }
  return map.data === undefined ? (
    <ScreenFrame
      title={mode === 'assign' ? m.map.assignTitle : m.map.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
    >
      <Skeleton height={420} radius={26} />
    </ScreenFrame>
  ) : (
    <Builder
      eventId={eventId}
      eyebrow={eyebrow}
      saved={map.data}
      mode={mode}
      onMode={setMode}
      onReload={() => {
        forgetDraft(eventId);
        void map.refetch();
      }}
    />
  );
}

function ScreenFrame({
  title,
  eyebrow,
  children,
}: {
  readonly title: string;
  readonly eyebrow?: string;
  readonly children: ReactNode;
}): ReactNode {
  const { colors } = useTheme();
  const eventId = useEventId();
  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: colors.bg, padding: 16, gap: 12 }}
    >
      <ScreenBackButton back={hubBack(eventId)} />
      {eyebrow === undefined ? null : <Text variant="sub">{eyebrow}</Text>}
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </SafeAreaView>
  );
}

/** The map's way back: the manager tools, or wherever it was opened from. */
function hubBack(eventId: EventId): ScreenBack {
  return { fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } };
}

interface BuilderProps {
  readonly eventId: EventId;
  readonly eyebrow: string | undefined;
  readonly saved: NonNullable<ReturnType<typeof useQuery<Parameters<typeof toDraft>[0]>>['data']>;
  readonly mode: Mode;
  readonly onMode: (mode: Mode) => void;
  readonly onReload: () => void;
}

function Builder({ eventId, eyebrow, saved, mode, onMode, onReload }: BuilderProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const screen = useWindowDimensions();
  const wide = screen.width >= WIDE;
  const touch = Platform.OS !== 'web';

  // The draft: resumed if one was left open for this map version, or the saved map.
  const [state, setState] = useState(() => {
    const kept = readDraft(eventId);
    if (kept?.version === saved.version) return kept;
    const base = toDraft(saved);
    return { history: startHistory(base), version: saved.version, base };
  });
  const history = state.history;
  const draft = history.present;
  const dirty = draft !== state.base;
  // The draft lives only while the app runs: no update reloads the app while it's unsaved.
  useHoldUpdates(dirty);
  const setHistory = (next: History<Draft>): void => {
    setState((current) => {
      const updated = { ...current, history: next };
      keepDraft(eventId, updated);
      return updated;
    });
  };

  // A newer saved map (another manager saved) with nothing changed here: take it.
  if (saved.version !== state.version && !dirty) {
    const base = toDraft(saved);
    setState({ history: startHistory(base), version: saved.version, base });
  }

  const [selection, setSelection] = useState<ItemRef[]>([]);
  const [dragFrom, setDragFrom] = useState<Draft | undefined>(undefined);
  const [canvas, setCanvas] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<MapView | undefined>(undefined);
  const [marqueeTool, setMarqueeTool] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [copying, setCopying] = useState(false);
  const [conflict, setConflict] = useState(false);
  const save = useOptimisticMutation(saveVenueMap);
  const assign = useOptimisticMutation(putAssignment);
  const invite = useOptimisticMutation(inviteToEvent);
  const roster = useQuery(rosterQuery(eventId)).data ?? [];
  const assignments = useQuery(assignmentsQuery(eventId)).data;
  const [addingPerson, setAddingPerson] = useState(false);
  // Only when the picker opens: everyone comandes knows, for someone who isn't on the roster yet.
  const known = useQuery({ ...knownMembersQuery(eventId), enabled: addingPerson }).data;

  const shownView = view ?? (canvas.width > 0 ? fitView(draft, canvas) : { scale: 1, x: 0, y: 0 });
  const centre = toMap(shownView, { x: canvas.width / 2, y: canvas.height / 2 });

  // Who has each table.
  const owner = new Map<string, MemberId>();
  for (const row of assignments?.assignments ?? []) for (const id of row.tableIds) owner.set(id, row.memberId);
  const names = new Map(roster.map((member) => [member.id, member]));
  const order = new Map(
    [...roster].sort((a, b) => a.shortName.localeCompare(b.shortName, 'ca')).map((member, index) => [member.id, index]),
  );
  const colorOf = (memberId: MemberId) => memberColors(theme, order.get(memberId) ?? 0);

  const change = (next: Draft): void => {
    setHistory(push(history, next));
  };

  const select = (refs: ItemRef[]): void => {
    if (refs.length > 0) haptics.selection();
    setSelection(refs);
  };

  // Edit actions ---------------------------------------------------------------------------------------------------

  const add = (kind: 'round' | 'rect' | 'landmark' | 'area'): void => {
    const result =
      kind === 'landmark'
        ? addLandmark(draft, m.map.newLandmark, centre, newIds)
        : kind === 'area'
          ? addArea(draft, m.map.newArea, centre, newIds)
          : addTable(draft, kind, centre, newIds);
    change(result.draft);
    setSelection([result.ref]);
    haptics.selection();
    const table = result.draft.tables.find((candidate) => candidate.id === result.ref.id);
    toast.show({
      message:
        kind === 'landmark'
          ? m.map.addedLandmark
          : kind === 'area'
            ? m.map.addedArea
            : m.map.addedTable(table?.label ?? ''),
      action: {
        label: m.map.undo,
        onPress: () => {
          setHistory(undo(push(history, result.draft)));
          setSelection([]);
        },
      },
    });
  };

  const remove = (): void => {
    if (selection.length === 0) return;
    const next = removeItems(draft, selection);
    const before = history;
    change(next);
    setSelection([]);
    haptics.warning();
    toast.show({
      message: m.map.removedItems(selection.length),
      action: {
        label: m.map.undo,
        onPress: () => {
          setHistory(undo(push(before, next)));
        },
      },
    });
  };

  const copySelection = (): void => {
    if (selection.length === 0) return;
    const result = duplicate(draft, selection, newIds);
    change(result.draft);
    setSelection(result.selection);
    haptics.selection();
    toast.show({ message: m.map.duplicated(result.selection.length) });
  };

  const nudge = (dx: number, dy: number): void => {
    if (selection.length > 0) change(moveItems(draft, selection, dx, dy));
  };

  const rotate = (by: number): void => {
    let next = draft;
    for (const ref of selection) {
      if (ref.kind !== 'table') continue;
      const table = next.tables.find((candidate) => candidate.id === ref.id);
      if (table !== undefined) next = updateTable(next, table.id, { rotation: normalizeRotation(table.rotation + by) });
    }
    change(next);
  };

  const doAlign = (edge: AlignEdge): void => {
    change(align(draft, selection, edge));
    haptics.selection();
  };

  const doDistribute = (axis: 'x' | 'y'): void => {
    change(distribute(draft, selection, axis));
    haptics.selection();
  };

  const onTap = (ref: ItemRef | undefined, additive: boolean): void => {
    if (mode === 'assign') {
      if (ref === undefined) return;
      if (ref.kind === 'landmark') {
        toast.info(m.map.noLandmarkOrders);
        return;
      }
      const ids =
        ref.kind === 'table'
          ? [ref.id]
          : savedMap.tables.filter((table) => table.areaId === ref.id).map((table) => table.id);
      togglePicked(ids);
      return;
    }
    if (ref === undefined) {
      if (!additive) setSelection([]);
      return;
    }
    select(additive ? toggleRef(selection, ref) : [ref]);
  };

  const onMarquee = (rect: Rect, additive: boolean): void => {
    if (mode === 'assign') {
      const ids = itemsInRect(savedMap, rect)
        .filter((ref) => ref.kind === 'table')
        .map((ref) => ref.id);
      if (ids.length === 0) return;
      haptics.selection();
      setPicked((current) => new Set([...current, ...ids]));
      return;
    }
    const found = itemsInRect(draft, rect);
    select(additive ? [...selection, ...found.filter((ref) => !hasRef(selection, ref))] : found);
  };

  // Keyboard, on the web.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || mode !== 'edit') return;
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        setHistory(event.shiftKey ? redo(history) : undo(history));
      } else if (command && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        copySelection();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        remove();
      } else if (event.key === 'Escape') {
        setSelection([]);
      } else if (event.key.startsWith('Arrow') && selection.length > 0) {
        event.preventDefault();
        const step = event.shiftKey ? 50 : 10;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        nudge(dx, dy);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  // Saving -------------------------------------------------------------------------------------------------------

  const askSave = async (): Promise<void> => {
    if (!dirty) {
      toast.info(m.map.nothingToSave);
      return;
    }
    if (!validateVenueMap(draft).ok) {
      haptics.warning();
      toast.error(m.map.invalid);
      return;
    }
    const guard = await guardChange({
      title: m.map.saveAsk,
      message: m.map.saveDetail(draft.tables.length),
      confirmLabel: m.map.saveYes,
      action: 'venueMap.edit',
      eventId,
    });
    if (guard === null) return;
    save.mutate(
      { eventId, version: state.version, map: draft, ...guard },
      {
        onSuccess: (map) => {
          forgetDraft(eventId);
          const base = toDraft(map);
          setState({ history: startHistory(base), version: map.version, base });
          haptics.success();
          toast.show({ message: m.map.savedVersion(map.version) });
        },
        onError: (error) => {
          if (error.is('versionConflict')) {
            haptics.warning();
            setConflict(true);
          }
        },
      },
    );
  };

  const copyFrom = async (name: string, from: Draft): Promise<void> => {
    setCopying(false);
    const yes = await confirm({ title: m.map.copyAsk(name), message: m.map.copyDetail, confirmLabel: m.map.copyYes });
    if (!yes) return;
    change({ ...from });
    setSelection([]);
    setView(undefined);
    toast.show({ message: m.map.copied(name) });
  };

  // Assigning ----------------------------------------------------------------------------------------------------

  const savedMap = state.base;
  const togglePicked = (ids: readonly string[]): void => {
    if (ids.length === 0) return;
    haptics.selection();
    setPicked((current) => {
      const next = new Set(current);
      const all = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  /** Gives the picked tables to one member: theirs grow, and the others lose them (one member per table). */
  const assignTo = async (
    member: Pick<RosterMember, 'id' | 'shortName'>,
    options: { readonly confirmed?: boolean } = {},
  ): Promise<void> => {
    const tables = [...picked];
    if (tables.length === 0) return;
    const guard = await guardChange({
      title: m.map.assignAsk(tables.length, member.shortName),
      message: m.map.assignDetail,
      confirmLabel: m.map.assignYes,
      action: 'assignments.edit',
      eventId,
      ...(options.confirmed === true ? { confirmed: true } : {}),
    });
    if (guard === null) return;
    const taken = new Set(tables);
    for (const row of assignments?.assignments ?? []) {
      if (row.memberId === member.id || !row.tableIds.some((id) => taken.has(id))) continue;
      assign.mutate({
        eventId,
        memberId: row.memberId,
        tableIds: row.tableIds.filter((id) => !taken.has(id)),
        ...guard,
      });
    }
    const mine = assignments?.assignments.find((row) => row.memberId === member.id)?.tableIds ?? [];
    const tableIds = [
      ...new Set<TableId>([
        ...mine,
        ...savedMap.tables.filter((table) => taken.has(table.id)).map((table) => table.id),
      ]),
    ];
    assign.mutate(
      { eventId, memberId: member.id, tableIds, ...guard },
      {
        onSuccess: () => {
          haptics.success();
        },
      },
    );
    setPicked(new Set());
    toast.show({ message: m.map.assignedDone(tables.length, member.shortName) });
  };

  /** Someone known who can't work here yet: an invitation (it takes effect at once), then the picked tables. */
  const inviteAndAssign = async (member: KnownMember): Promise<void> => {
    const count = picked.size;
    const guard = await guardChange({
      title: m.map.inviteAsk(member.shortName),
      message: count === 0 ? m.map.inviteDetail : m.map.inviteAndAssignDetail(count),
      confirmLabel: m.map.inviteYes,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email: member.email, ...guard },
      {
        onSuccess: () => {
          if (count === 0) {
            haptics.success();
            toast.show({ message: m.map.invitedNow(member.shortName) });
            return;
          }
          void assignTo(member, { confirmed: true });
        },
      },
    );
  };

  /** Someone new gets an invitation; their tables wait until they've signed in. */
  const inviteNew = async (email: string): Promise<void> => {
    const guard = await guardChange({
      title: m.map.inviteAsk(email),
      message: m.map.inviteDetail,
      confirmLabel: m.map.inviteYes,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.map.invitedLater });
        },
      },
    );
  };

  const unassign = async (): Promise<void> => {
    const tables = [...picked];
    if (tables.length === 0) return;
    const guard = await guardChange({
      title: m.map.unassignAsk(tables.length),
      message: m.map.unassignDetail,
      confirmLabel: m.map.unassignYes,
      action: 'assignments.edit',
      eventId,
    });
    if (guard === null) return;
    const taken = new Set(tables);
    for (const row of assignments?.assignments ?? []) {
      if (!row.tableIds.some((id) => taken.has(id))) continue;
      assign.mutate({
        eventId,
        memberId: row.memberId,
        tableIds: row.tableIds.filter((id) => !taken.has(id)),
        ...guard,
      });
    }
    setPicked(new Set());
    toast.show({ message: m.map.unassignedDone(tables.length) });
  };

  const paint = (tableId: string): TablePaint | undefined => {
    const memberId = owner.get(tableId);
    if (memberId === undefined) return undefined;
    return { ...colorOf(memberId), initial: initials(names.get(memberId)?.shortName ?? '?') };
  };

  // Layout -------------------------------------------------------------------------------------------------------

  const shownMap = mode === 'assign' ? savedMap : draft;
  const canvasView = (
    <View style={{ flex: 1, minHeight: wide ? 0 : Math.max(300, screen.height * 0.46) }}>
      <MapCanvas
        draft={shownMap}
        mode={mode}
        selection={selection}
        picked={picked}
        paint={paint}
        view={shownView}
        onView={setView}
        marqueeTool={marqueeTool}
        onTap={onTap}
        onMoveStart={() => {
          haptics.impact();
          setDragFrom(draft);
        }}
        onMove={(dx, dy) => {
          if (dragFrom !== undefined) setHistory(replacePresent(history, moveItems(dragFrom, selection, dx, dy)));
        }}
        onMoveEnd={() => {
          if (dragFrom !== undefined && draft !== dragFrom) setHistory(push({ ...history, present: dragFrom }, draft));
          setDragFrom(undefined);
        }}
        onMarquee={onMarquee}
        onSize={(size) => {
          setCanvas(size);
        }}
        accessibilityLabel={`${m.map.canvas}: ${String(shownMap.tables.length)} ${m.map.tables}`}
      />
      <View
        style={{ position: 'absolute', top: 12, right: 14, left: 14, alignItems: 'flex-end' }}
        pointerEvents="box-none"
      >
        <View
          style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.primarySoft }}
          pointerEvents="none"
        >
          <Text variant="label" color={colors.text}>
            {mode === 'assign' ? m.map.hintAssign : touch || !wide ? m.map.hintEdit : m.map.hintEditMouse}
          </Text>
        </View>
      </View>
      <View style={{ position: 'absolute', bottom: 12, right: 12, flexDirection: 'row', gap: 6 }}>
        <IconButton
          glyph="minus"
          variant="plain"
          accessibilityLabel={m.map.zoomOut}
          onPress={() => {
            setView(zoomAt(shownView, 1 / 1.25, { x: canvas.width / 2, y: canvas.height / 2 }));
          }}
        />
        <IconButton
          glyph="map"
          variant="plain"
          accessibilityLabel={m.map.fit}
          onPress={() => {
            setView(undefined);
          }}
        />
        <IconButton
          glyph="plus"
          variant="plain"
          accessibilityLabel={m.map.zoomIn}
          onPress={() => {
            setView(zoomAt(shownView, 1.25, { x: canvas.width / 2, y: canvas.height / 2 }));
          }}
        />
      </View>
    </View>
  );

  const tools = (
    <>
      <Tool
        wide={wide}
        label={m.map.addRound}
        icon="round"
        onPress={() => {
          add('round');
        }}
      />
      <Tool
        wide={wide}
        label={m.map.addRect}
        icon="rect"
        onPress={() => {
          add('rect');
        }}
      />
      <Tool
        wide={wide}
        label={m.map.addLandmark}
        icon="landmark"
        onPress={() => {
          add('landmark');
        }}
      />
      <Tool
        wide={wide}
        label={m.map.addArea}
        icon="area"
        onPress={() => {
          add('area');
        }}
      />
      {touch ? (
        <Chip
          label={m.map.select}
          glyph="check"
          selected={marqueeTool}
          onPress={() => {
            setMarqueeTool(!marqueeTool);
          }}
        />
      ) : null}
      <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }}>
        <IconButton
          glyph="undo"
          variant="plain"
          accessibilityLabel={m.map.undo}
          disabled={!canUndo(history)}
          onPress={() => {
            setHistory(undo(history));
          }}
        />
        <IconButton
          glyph="redo"
          variant="plain"
          accessibilityLabel={m.map.redo}
          disabled={!canRedo(history)}
          onPress={() => {
            setHistory(redo(history));
          }}
        />
      </View>
    </>
  );

  const panel =
    mode === 'edit' ? (
      <Inspector
        draft={draft}
        selection={selection}
        onTable={(id, patch) => {
          change(updateTable(draft, id, patch));
        }}
        onLandmark={(id, patch) => {
          change(updateLandmark(draft, id, patch));
        }}
        onLandmarkSize={(id, size) => {
          change(resizeLandmark(draft, id, size));
        }}
        onArea={(id, patch) => {
          change(updateArea(draft, id, patch));
        }}
        onNudge={nudge}
        onRotate={rotate}
        onAlign={doAlign}
        onDistribute={doDistribute}
        onDuplicate={copySelection}
        onRemove={remove}
        onSelect={setSelection}
        onPrint={(tableId) => {
          router.push({ pathname: '/[eventId]/manage/print-tables', params: { eventId, table: tableId } });
        }}
      />
    ) : (
      <AssignPanel
        map={savedMap}
        members={roster}
        owner={owner}
        picked={picked}
        onClear={() => {
          setPicked(new Set());
        }}
        onUnassign={() => {
          void unassign();
        }}
        onAssign={(member) => {
          void assignTo(member);
        }}
        {...(dirty ? { blocked: m.map.saveFirst } : {})}
        colorOf={colorOf}
        onAddPerson={() => {
          setAddingPerson(true);
        }}
      />
    );

  const header = (
    <View
      style={{
        flexDirection: wide ? 'row' : 'column',
        alignItems: wide ? 'center' : 'stretch',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 18,
        paddingTop: 14,
        paddingBottom: 10,
      }}
    >
      <View style={{ gap: 2, flexShrink: 1, alignItems: 'flex-start' }}>
        <ScreenBackButton back={hubBack(eventId)} />
        {eyebrow === undefined ? null : <Text variant="sub">{eyebrow}</Text>}
        <Text variant="title" size={30} accessibilityRole="header">
          {mode === 'assign' ? m.map.assignTitle : m.map.title}
        </Text>
      </View>
      <View style={{ minWidth: wide ? 320 : undefined }}>
        <SegmentedControl
          accessibilityLabel={m.map.title}
          value={mode}
          onChange={(next) => {
            setSelection([]);
            setPicked(new Set());
            onMode(next);
          }}
          segments={[
            { value: 'edit', label: m.map.modes.edit },
            { value: 'assign', label: m.map.modes.assign },
          ]}
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Button
          label={m.print.fromMap}
          icon="qr"
          size="sm"
          onPress={() => {
            router.push({ pathname: '/[eventId]/manage/print-tables', params: { eventId } });
          }}
        />
        <Button
          label={m.map.copy}
          size="sm"
          onPress={() => {
            setCopying(true);
          }}
        />
        <View style={{ alignItems: 'flex-end', minWidth: 110, flexGrow: wide ? 0 : 1 }}>
          <Text variant="bodyStrong" size={14}>
            {m.map.version(state.version)}
          </Text>
          <Text variant="caption" tone={dirty ? 'bad' : 'secondary'}>
            {dirty ? m.map.unsaved : m.map.saved}
          </Text>
        </View>
        <Button
          label={m.map.save}
          icon="check"
          variant="primary"
          size="sm"
          loading={save.isPending}
          onPress={() => {
            void askSave();
          }}
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      {wide ? (
        <View
          style={{ flex: 1, flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingBottom: 16, minHeight: 0 }}
        >
          {mode === 'edit' ? (
            <Card padding={10} style={{ width: 132, gap: 10 }}>
              <Text variant="label" tone="secondary" align="center">
                {m.map.add}
              </Text>
              <ScrollView contentContainerStyle={{ gap: 8, alignItems: 'stretch' }}>
                {tools}
                <View style={{ alignItems: 'center', gap: 2, paddingTop: 10 }}>
                  <Text variant="amount" size={32}>
                    {String(draft.tables.length)}
                  </Text>
                  <Text variant="caption">{m.map.tables}</Text>
                  <Text variant="caption" align="center">
                    {m.map.others(draft.landmarks.length, draft.areas.length)}
                  </Text>
                </View>
              </ScrollView>
            </Card>
          ) : null}
          {canvasView}
          <Card padding={16} style={{ width: 310 }}>
            <ScrollView contentContainerStyle={{ gap: 14 }}>{panel}</ScrollView>
          </Card>
        </View>
      ) : (
        <View style={{ flex: 1, gap: 10, paddingBottom: 12 }}>
          {mode === 'edit' ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingHorizontal: 16, alignItems: 'center' }}
              style={{ flexGrow: 0, flexShrink: 0, minHeight: 52 }}
            >
              {tools}
            </ScrollView>
          ) : null}
          <View style={{ paddingHorizontal: 16, flex: 1, minHeight: 300 }}>{canvasView}</View>
          <Card padding={16} style={{ marginHorizontal: 16, maxHeight: screen.height * 0.4 }}>
            <ScrollView contentContainerStyle={{ gap: 14 }}>{panel}</ScrollView>
          </Card>
        </View>
      )}
      <MemberPicker
        open={addingPerson}
        onClose={() => {
          setAddingPerson(false);
        }}
        title={m.map.addPersonTitle}
        lead={m.map.addPersonLead}
        members={known?.filter((member) => !member.canWork)}
        onPick={(member) => {
          void inviteAndAssign(member);
        }}
        email={{
          problem: invitationEmailProblem,
          onPick: (email) => {
            void inviteNew(email);
          },
        }}
      />
      <CopySheet
        eventId={eventId}
        open={copying}
        onClose={() => {
          setCopying(false);
        }}
        onPick={(name, from) => {
          void copyFrom(name, from);
        }}
      />
      <Dialog
        open={conflict}
        title={m.map.conflict}
        message={m.map.conflictDetail}
        confirmLabel={m.map.reload}
        onConfirm={() => {
          setConflict(false);
          onReload();
          const base = toDraft(saved);
          setState({ history: startHistory(base), version: saved.version, base });
        }}
        onCancel={() => {
          setConflict(false);
        }}
      />
    </SafeAreaView>
  );
}

/** «Copiar d'un altre esdeveniment»: the other events' maps, to start from a copy (table ids kept: QR codes work). */
function CopySheet({
  eventId,
  open,
  onClose,
  onPick,
}: {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onPick: (name: string, map: Draft) => void;
}): ReactNode {
  const events = useQuery({ ...eventsQuery(), enabled: open }).data ?? [];
  const others = events.filter((event) => event.id !== eventId);
  const [loading, setLoading] = useState<string | undefined>(undefined);
  return (
    <Sheet open={open} onClose={onClose} title={m.map.copy}>
      <Text variant="sub" size={14}>
        {m.map.copyLead}
      </Text>
      {others.length === 0 ? <Text variant="bodyStrong">{m.map.noOtherEvents}</Text> : null}
      <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
        {others.map((event, index) => (
          <ListRow
            key={event.id}
            title={event.name}
            subtitle={loading === event.id ? '…' : (event.startsAt?.slice(0, 4) ?? '')}
            divider={index < others.length - 1}
            onPress={() => {
              setLoading(event.id);
              queryClient
                .query(venueMapQuery(event.id))
                .then((map) => {
                  onPick(event.name, toDraft(map));
                })
                .catch(() => {
                  toast.error(m.map.noOtherEvents);
                })
                .finally(() => {
                  setLoading(undefined);
                });
            }}
          />
        ))}
      </Card>
      <Button label={t.common.cancel} variant="soft" onPress={onClose} />
    </Sheet>
  );
}

/** The tool icons (MapBuilder.dc.html › Left toolbar), on a 24-unit grid. */
const TOOL_ICONS = {
  round: 'M12 6.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 1 1 0-11zM12 2.1v.1M12 21.8v.1M2.1 12h.1M21.8 12h.1',
  rect: 'M6 8h12a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 18 16H6a2.5 2.5 0 0 1-2.5-2.5v-3A2.5 2.5 0 0 1 6 8zM7 4.8h2.5M14.5 4.8H17M7 19.2h2.5M14.5 19.2H17',
  landmark: 'M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21zM12 8.3a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4',
  area: 'M7.5 4.5h9a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-9a4 4 0 0 1-4-4v-7a4 4 0 0 1 4-4z',
} as const;

/** «Taula rodona», «Zona»…: a tile in the laptop's toolbar, a chip on a phone. */
function Tool({
  wide,
  label,
  icon,
  onPress,
}: {
  readonly wide: boolean;
  readonly label: string;
  readonly icon: keyof typeof TOOL_ICONS;
  readonly onPress: () => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const drawing = (size: number) => (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={colors.primary}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <Path d={TOOL_ICONS[icon]} {...(icon === 'area' ? { strokeDasharray: '3 2.6' } : {})} />
    </Svg>
  );
  if (!wide) {
    return (
      <PressableScale
        accessibilityLabel={label}
        onPress={onPress}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: 44,
          paddingLeft: 10,
          paddingRight: 16,
          borderRadius: 999,
          backgroundColor: colors.surface,
          boxShadow: boxShadow(theme.shadows.small),
        }}
      >
        {drawing(22)}
        <Text variant="bodyStrong" size={14}>
          {label}
        </Text>
      </PressableScale>
    );
  }
  return (
    <PressableScale
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: 92,
        paddingVertical: 10,
        paddingHorizontal: 4,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        borderRadius: 20,
        backgroundColor: colors.surface2,
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.surface,
          boxShadow: boxShadow(theme.shadows.small),
        }}
      >
        {drawing(28)}
      </View>
      <Text variant="label" size={13} align="center" color={colors.text}>
        {label}
      </Text>
    </PressableScale>
  );
}
