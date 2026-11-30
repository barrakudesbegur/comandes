import { onlineManager } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';

import { keys, queryClient, upsertOrder } from '@/api';
import { EventProvider } from '@/shell/event-context';

import { BarView } from './BarView.tsx';
import { BarDeviceProvider } from './device.tsx';
import { createFakeBar, type FakeBar } from './fake.ts';
import { DEMO_BARRA, DEMO_EVENT_ID, demoMember, demoMenu, demoRoster, demoStations } from './fixtures.ts';
import { rosterQuery, stationsQuery } from './queries.ts';
import { setBarClient } from './source.ts';

/**
 * The bar view on made-up data (`/dev/bar`, dev builds only): a shared tablet at the Quina's bar, with the BarView
 * mockup's queue and shelf. Changes go to a fake API (fake.ts) through the real mutations; «Simular nova comanda»
 * brings an order in as the socket would, and «Tallar la connexió» takes the app offline so changes queue up.
 */
function seed(fake: FakeBar): void {
  const now = Date.now();
  // Nothing under the demo event fetches: its data is all here.
  queryClient.setQueryDefaults(keys.event.all(DEMO_EVENT_ID), { enabled: false, staleTime: Infinity, retry: false });
  queryClient.setQueryData(keys.orders.open(DEMO_EVENT_ID), fake.orders());
  queryClient.setQueryData(keys.event.detail(DEMO_EVENT_ID), fake.event());
  queryClient.setQueryData(keys.event.menu(DEMO_EVENT_ID), demoMenu(now));
  queryClient.setQueryData(stationsQuery(DEMO_EVENT_ID).queryKey, { items: demoStations(now - 86_400_000) });
  queryClient.setQueryData(rosterQuery(DEMO_EVENT_ID).queryKey, { members: demoRoster() });
}

export function DemoBar(): ReactNode {
  const [fake] = useState(() => {
    const created = createFakeBar();
    setBarClient(created.client);
    seed(created);
    return created;
  });
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    setBarClient(fake.client);
    return () => {
      setBarClient(undefined);
      onlineManager.setOnline(true);
      queryClient.removeQueries({ queryKey: keys.event.all(DEMO_EVENT_ID) });
    };
  }, [fake]);

  return (
    <EventProvider eventId={DEMO_EVENT_ID}>
      <BarDeviceProvider
        value={{
          eventId: DEMO_EVENT_ID,
          shared: true,
          stationId: DEMO_BARRA,
          member: { id: demoMember('Arnau'), shortName: 'Arnau' },
          manager: true,
          demo: {
            connected,
            setConnected: (next) => {
              setConnected(next);
              onlineManager.setOnline(next);
            },
            simulateOrder: () => {
              upsertOrder(queryClient, fake.arrive());
            },
          },
        }}
      >
        <BarView />
      </BarDeviceProvider>
    </EventProvider>
  );
}
