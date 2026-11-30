import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/event-room.ts';

describe('the Worker', () => {
  it('answers GET /v1/health', async () => {
    const response = await exports.default.fetch('https://comandes.test/v1/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('reaches an EventRoom', async () => {
    const stub = env.EVENT_ROOM.getByName('evt_test');
    expect(await stub.ping()).toBe('pong');
    await runInDurableObject(stub, (room: EventRoom) => {
      expect(room.ping()).toBe('pong');
    });
  });
});
