import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useMe } from '@/auth/session';
import { rosterQuery } from '@/features/bar/queries';
import { useActingMember } from '@/features/bar/stores';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Avatar, CONNECTION_BADGE_SIZE, Glyph, PressableScale } from '@/ui';

/**
 * The profile button at the top right of the main sections (Comandes, Nova, Per portar): the member's photo, or their
 * coloured initial. It pushes the profile (screens.md › Profile). On a shared device it shows whoever picked their
 * name (the acting member), or an empty face while nobody has.
 */
export function ProfileButton(): ReactNode {
  const eventId = useEventId();
  const { me } = useMe();
  const { colors } = useTheme();
  const shared = me?.device.kind === 'shared';
  const acting = useActingMember(shared ? eventId : undefined);
  const actingPhoto = useQuery({
    ...rosterQuery(eventId),
    enabled: acting !== undefined,
    select: (members) => members.find((member) => member.id === acting?.memberId)?.avatarUrl,
  }).data;

  const person = shared
    ? acting === undefined
      ? undefined
      : { name: acting.shortName, seed: acting.memberId, photo: actingPhoto }
    : me === undefined
      ? undefined
      : { name: me.member.shortName, seed: me.member.id, photo: me.member.avatarUrl };

  return (
    <PressableScale
      accessibilityLabel={t.profile.button(person?.name)}
      scaleTo={0.92}
      hitSlop={4}
      onPress={() => {
        router.push({ pathname: '/[eventId]/profile', params: { eventId } });
      }}
    >
      {person === undefined ? (
        <View
          style={{
            width: CONNECTION_BADGE_SIZE,
            height: CONNECTION_BADGE_SIZE,
            borderRadius: CONNECTION_BADGE_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface2,
          }}
        >
          <Glyph name="me" color={colors.text2} size={24} />
        </View>
      ) : (
        <Avatar name={person.name} seed={person.seed} photo={person.photo} size={CONNECTION_BADGE_SIZE} />
      )}
    </PressableScale>
  );
}
