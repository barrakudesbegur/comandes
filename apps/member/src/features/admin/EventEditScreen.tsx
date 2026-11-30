import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { DEFAULT_TABLE_LINK_TEMPLATE, isTableLinkTemplate, type EventId } from '@comandes/domain';

import { useOptimisticMutation, type Event } from '@/api';
import { eventsQuery } from '@/features/manage/data/queries';
import { guardChange } from '@/features/manage/guard';
import { haptics } from '@/platform/haptics';
import { Banner, Button, Card, Pill, Text, TextField, toast } from '@/ui';

import { dateTimeInput, parseDateTime, SLUG_PATTERN, slugify } from './format.ts';
import { copyEventFrom, createEvent, updateEvent } from './mutations.ts';
import { ChoiceChips, FieldGroup, Loaded, MultiChips } from './parts.tsx';
import { AdminPage, Column, Columns } from './shell.tsx';
import { a } from './strings.ts';

type Part = 'menu' | 'stations' | 'venueMap';
const PARTS: readonly Part[] = ['menu', 'stations', 'venueMap'];

/** One event: create it, change its name, dates and venue address, or copy an earlier one into it. */
export function EventEditScreen({ eventId }: { readonly eventId?: EventId }): ReactNode {
  const query = useQuery(eventsQuery());
  return (
    <AdminPage
      title={
        eventId === undefined
          ? a.events.newTitle
          : (query.data?.find((event) => event.id === eventId)?.name ?? a.sections.events)
      }
      back={{ label: a.sections.events, href: '/admin/events' }}
    >
      <Loaded query={query}>
        {(events) => {
          const event = events.find((candidate) => candidate.id === eventId);
          return (
            <Columns>
              <Column flex={3}>
                <EventForm key={event?.id ?? 'new'} event={event} />
              </Column>
              {event === undefined ? null : (
                <Column flex={2}>
                  <CopyFrom event={event} events={events} />
                </Column>
              )}
            </Columns>
          );
        }}
      </Loaded>
    </AdminPage>
  );
}

function EventForm({ event }: { readonly event: Event | undefined }): ReactNode {
  const create = useOptimisticMutation(createEvent);
  const update = useOptimisticMutation(updateEvent);
  const [name, setName] = useState(event?.name ?? '');
  const [slug, setSlug] = useState(event?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(event !== undefined);
  const [starts, setStarts] = useState(() => dateTimeInput(event?.startsAt));
  const [address, setAddress] = useState(event?.venueAddress ?? '');
  const [template, setTemplate] = useState(event?.tableLinkTemplate ?? '');
  const [tried, setTried] = useState(false);

  const startsAt = parseDateTime(starts);
  const errors = {
    name: name.trim() === '' ? a.product.needName : undefined,
    slug: SLUG_PATTERN.test(slug) && slug.length >= 2 ? undefined : a.events.badSlug,
    starts: startsAt === undefined ? a.events.badDate : undefined,
    template: template.trim() === '' || isTableLinkTemplate(template.trim()) ? undefined : a.events.badTableLink,
  };
  const valid = Object.values(errors).every((error) => error === undefined);
  const shown = (key: keyof typeof errors) => (tried && errors[key] !== undefined ? { error: errors[key] } : {});

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid || startsAt === undefined) return;
    if (event === undefined) {
      const guard = await guardChange({
        title: a.events.createAsk(name.trim()),
        message: a.events.createDetail,
        confirmLabel: a.events.createYes,
        action: 'event.create',
      });
      if (guard === null) return;
      create.mutate(
        {
          event: {
            name: name.trim(),
            slug,
            ...(startsAt === null ? {} : { startsAt }),
            ...(address.trim() === '' ? {} : { venueAddress: address.trim() }),
            ...(template.trim() === '' ? {} : { tableLinkTemplate: template.trim() }),
          },
          ...guard,
        },
        {
          onSuccess: (created) => {
            haptics.success();
            toast.show({ message: a.events.created(created.name) });
            router.replace({ pathname: '/admin/events/[id]', params: { id: created.id } });
          },
        },
      );
      return;
    }
    const guard = await guardChange({
      title: a.events.saveAsk(event.name),
      message: a.events.saveDetail,
      confirmLabel: a.events.saveYes,
      action: 'event.editSettings',
      eventId: event.id,
    });
    if (guard === null) return;
    update.mutate(
      {
        eventId: event.id,
        patch: {
          ...(name.trim() === event.name ? {} : { name: name.trim() }),
          ...(slug === event.slug ? {} : { slug }),
          ...(startsAt === (event.startsAt ?? null) ? {} : { startsAt }),
          ...(address.trim() === (event.venueAddress ?? '')
            ? {}
            : { venueAddress: address.trim() === '' ? null : address.trim() }),
          ...(template.trim() === event.tableLinkTemplate
            ? {}
            : { tableLinkTemplate: template.trim() === '' ? null : template.trim() }),
        },
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.events.savedDone });
        },
      },
    );
  };

  return (
    <Card padding={16} style={{ gap: 14 }}>
      {event === undefined ? null : (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Pill
            label={a.events.status[event.status]}
            tone={event.status === 'open' ? 'ok' : event.status === 'draft' ? 'warn' : 'neutral'}
          />
          <Button
            label={a.events.open}
            size="sm"
            variant="tint"
            icon="arrowRight"
            onPress={() => {
              router.push({ pathname: '/[eventId]/manage', params: { eventId: event.id } });
            }}
          />
        </View>
      )}
      <TextField
        label={a.events.name}
        value={name}
        onChangeText={(text) => {
          setName(text);
          if (!slugTouched) setSlug(slugify(text));
        }}
        {...shown('name')}
      />
      <TextField
        label={a.events.slug}
        value={slug}
        onChangeText={(text) => {
          setSlugTouched(true);
          setSlug(text.toLowerCase());
        }}
        autoCapitalize="none"
        hint={a.events.slugHint}
        {...shown('slug')}
      />
      <TextField
        label={a.events.startsAt}
        value={starts}
        onChangeText={setStarts}
        placeholder="27/12/2026 21:00"
        hint={a.events.startsAtHint}
        {...shown('starts')}
      />
      <TextField
        label={a.events.venueAddress}
        value={address}
        onChangeText={setAddress}
        hint={a.events.venueAddressHint}
        multiline
      />
      <TextField
        label={a.events.tableLink}
        value={template}
        onChangeText={setTemplate}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder={DEFAULT_TABLE_LINK_TEMPLATE}
        hint={a.events.tableLinkHint}
        {...shown('template')}
      />
      <Button
        label={event === undefined ? a.events.add : a.save}
        variant="primary"
        icon={event === undefined ? 'plus' : 'check'}
        loading={create.isPending || update.isPending}
        style={{ alignSelf: 'flex-start', minWidth: 180 }}
        onPress={() => {
          void submit();
        }}
      />
    </Card>
  );
}

function CopyFrom({ event, events }: { readonly event: Event; readonly events: readonly Event[] }): ReactNode {
  const copy = useOptimisticMutation(copyEventFrom);
  const sources = events.filter((other) => other.id !== event.id);
  const [source, setSource] = useState<EventId | undefined>(sources[0]?.id);
  const [parts, setParts] = useState<Part[]>([...PARTS]);
  const draft = event.status === 'draft';
  const from = sources.find((other) => other.id === source);

  const submit = async (): Promise<void> => {
    if (from === undefined || parts.length === 0) return;
    const guard = await guardChange({
      title: a.events.copyAsk(from.name, event.name),
      message: a.events.copyDetail,
      confirmLabel: a.events.copyYes,
      action: 'event.copyFrom',
      eventId: event.id,
    });
    if (guard === null) return;
    copy.mutate(
      { eventId: event.id, sourceEventId: from.id, parts, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.events.copied(from.name) });
        },
      },
    );
  };

  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.events.copy}</Text>
      <Text variant="sub">{a.events.copyLead}</Text>
      {!draft ? <Banner tone="info" glyph="info" title={a.events.copyOnlyDraft} /> : null}
      <FieldGroup label={a.events.copyFrom}>
        <ChoiceChips
          value={source}
          onChange={setSource}
          options={sources.map((other) => ({ value: other.id, label: other.name }))}
        />
      </FieldGroup>
      <FieldGroup label={a.events.copyParts} {...(parts.length === 0 ? { hint: a.events.pickParts } : {})}>
        <MultiChips
          values={parts}
          onChange={setParts}
          options={PARTS.map((part) => ({ value: part, label: a.events.parts[part] }))}
        />
      </FieldGroup>
      <Button
        label={a.events.copy}
        variant="plain"
        icon="copy"
        disabled={!draft || from === undefined || parts.length === 0}
        loading={copy.isPending}
        onPress={() => {
          void submit();
        }}
      />
    </Card>
  );
}
