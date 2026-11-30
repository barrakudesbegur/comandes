import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { listDevices } from '../../db/devices.ts';
import { ApiProblem } from '../../http/problem.ts';
import { queryRoom } from '../../room/stub.ts';

/** Stations' procedures: each runs one room command, which authorizes `station.edit`. */

export const list = os.stations.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'stations.list', {}, await roomCaller(ctx, eventId));
});

export const create = os.stations.create.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(ctx, input.params.eventId, 'stations.create', input.body, {
    approvalAction: 'station.edit',
  });
  return value;
});

export const update = os.stations.update.handler(async ({ context: ctx, input }) => {
  const { eventId, stationId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'stations.update',
    { stationId, patch: input.body },
    { approvalAction: 'station.edit' },
  );
  return value;
});

/** Refused while a shared device is enrolled for the station (D1), and by the room if anything else uses it. */
export const remove = os.stations.delete.handler(async ({ context: ctx, input }) => {
  const { eventId, stationId } = input.params;
  const devices = await listDevices(ctx.env.DB, { eventId });
  const enrolled = devices.some(
    (device) =>
      device.kind === 'shared' &&
      device.stationId === stationId &&
      device.revokedAt === undefined &&
      (device.expiresAt === undefined || device.expiresAt > ctx.now.toISOString()),
  );
  if (enrolled) throw new ApiProblem('conflict', {}, 'A shared device is enrolled for this station: revoke it first.');
  await runInRoom(ctx, eventId, 'stations.delete', { stationId }, { approvalAction: 'station.edit' });
});

export const STATION_PROCEDURES = { list, create, update, delete: remove };
