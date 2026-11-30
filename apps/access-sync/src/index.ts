import { WorkerEntrypoint } from 'cloudflare:workers';

import { editList, listConfig, type ListResult } from './list.ts';

/**
 * comandes-access-sync: a Worker with no route of its own (`workers_dev` and preview URLs off, no routes), reached
 * only through the main Worker's `ACCESS_SYNC` service binding. Its RPC entrypoint offers exactly two methods, so
 * the broad Zero Trust token it holds can do nothing else from the API.
 */
export class AccessSync extends WorkerEntrypoint<Env> {
  /** Adds an email to `comandes-external` (an invitation was created). */
  add(email: string): Promise<ListResult> {
    return editList(listConfig({ ...this.env }), 'add', email);
  }

  /** Removes an email from `comandes-external` (its last invitation was revoked or ended). */
  remove(email: string): Promise<ListResult> {
    return editList(listConfig({ ...this.env }), 'remove', email);
  }
}

export default {
  fetch: () => new Response(null, { status: 404 }),
} satisfies ExportedHandler<Env>;
