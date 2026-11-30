import { useQuery } from '@tanstack/react-query';

import type { EventId, MemberId, StationId } from '@comandes/domain';

import { useMe } from '@/auth/session';
import { stationsQuery } from '@/features/bar/queries';
import { t } from '@/strings';

/**
 * Which cash box this device's cash goes into and comes out of (domain.md › Cash boxes): a shared device uses its
 * station's box, a personal device its member's. The API picks the box from the device; this says the same thing on
 * screen («a la caixa de la Barra», «a la teva caixa») and lets a change update the box's figures at once.
 */
export type DeviceBox =
  | { readonly kind: 'station'; readonly stationId: StationId }
  | { readonly kind: 'member'; readonly memberId: MemberId };

export interface DeviceCashBox {
  /** Undefined until `GET /me` is known. */
  readonly box: DeviceBox | undefined;
  /** «la teva caixa», «la caixa de la Barra». */
  readonly name: string;
}

export function useDeviceCashBox(eventId: EventId): DeviceCashBox {
  const { me } = useMe();
  const shared = me?.device.kind === 'shared';
  const stationId = shared ? me.device.stationId : undefined;
  const stations = useQuery({ ...stationsQuery(eventId), enabled: stationId !== undefined });
  if (me === undefined) return { box: undefined, name: t.cashBox.mine };
  if (!shared) return { box: { kind: 'member', memberId: me.member.id }, name: t.cashBox.mine };
  const station = stations.data?.find((candidate) => candidate.id === stationId);
  return {
    box: stationId === undefined ? undefined : { kind: 'station', stationId },
    name: t.cashBox.station(station?.name),
  };
}
