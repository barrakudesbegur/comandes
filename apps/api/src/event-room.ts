import { DurableObject } from 'cloudflare:workers';

/**
 * One per event (ADR 0003), named by the event id, with SQLite storage (wrangler.jsonc › migrations). It is the
 * only writer for the event's data and keeps the event log (`seq`). A stub until the API platform workstream.
 */
export class EventRoom extends DurableObject<Env> {
  /** Answers an RPC call, so the scaffold's test can reach a room. */
  ping(): string {
    return 'pong';
  }
}
