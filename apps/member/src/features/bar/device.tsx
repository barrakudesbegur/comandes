import { createContext, use, type ReactNode } from 'react';

import type { EventId, MemberId, StationId } from '@comandes/domain';

import { useLiveStatus, useOnline, usePendingChanges } from '@/api';

/**
 * Where the bar view runs: which event and station, whether this is a shared device (domain.md › Devices), and the
 * session's member (on a shared device, the manager who enrolled it). The route works it out from `GET /me`; the
 * demo (`/dev/bar`) passes made-up values and a few controls.
 */
export interface BarDevice {
  readonly eventId: EventId;
  readonly shared: boolean;
  readonly stationId: StationId | undefined;
  readonly member: { readonly id: MemberId; readonly shortName: string } | undefined;
  /** Whether the session's member manages the event (or is an admin), on a personal device. */
  readonly manager: boolean;
  readonly demo?: BarDemo;
}

export interface BarDemo {
  readonly connected: boolean;
  readonly setConnected: (connected: boolean) => void;
  readonly simulateOrder: () => void;
}

const BarDeviceContext = createContext<BarDevice | null>(null);

export function BarDeviceProvider({
  value,
  children,
}: {
  readonly value: BarDevice;
  readonly children: ReactNode;
}): ReactNode {
  return <BarDeviceContext value={value}>{children}</BarDeviceContext>;
}

export function useBarDevice(): BarDevice {
  const device = use(BarDeviceContext);
  if (device === null) throw new Error('useBarDevice needs <BarDeviceProvider> (the bar route provides it)');
  return device;
}

export type BarConnection = 'open' | 'reconnecting' | 'offline';

/** The live socket and the network, as the header and the reconnecting banner show them. */
export function useBarConnection(): { readonly state: BarConnection; readonly pending: number } {
  const device = useBarDevice();
  const state = useBarConnectionFor(device.eventId);
  const pending = usePendingChanges();
  if (device.demo !== undefined) return { state: device.demo.connected ? 'open' : 'offline', pending };
  return { state, pending };
}

/** The connection state of an event's live socket, outside the bar view's provider (the enrol screen). */
export function useBarConnectionFor(eventId: EventId): BarConnection {
  const live = useLiveStatus(eventId);
  const online = useOnline();
  if (!online) return 'offline';
  return live === 'open' ? 'open' : 'reconnecting';
}
