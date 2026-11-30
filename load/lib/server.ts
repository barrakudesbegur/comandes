import { execFileSync } from 'node:child_process';

import { z } from 'zod';

import { type Api, parse } from './api.ts';
import { Stats } from './schemas.ts';

/**
 * What the script reads from the server itself:
 * - the room's rows written, from the local-only `GET /v1/internal/rooms/{eventId}/stats` (ENVIRONMENT=local);
 * - the CPU time of the workerd processes serving the port (local workerd reports no per-request CPU, so the script
 *   divides the process's CPU by the requests: an upper bound, since it includes the runtime and the dev proxy).
 */

export async function roomStats(api: Api, eventId: string): Promise<Stats> {
  const result = await api.call('internal stats', `/v1/internal/rooms/${eventId}/stats`);
  if (!result.ok) {
    throw new Error(`No room stats (${String(result.status)}): is the API built with the stats endpoint?`);
  }
  return parse('internal stats', Stats, result.body);
}

/** The pids of the workerd processes that the wrangler serving `port` started. */
export function workerdPids(port: number): number[] {
  try {
    const listener = execFileSync('lsof', ['-t', '-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
      .trim()
      .split('\n')[0];
    if (listener === undefined || listener === '') return [];
    const table = execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((line) => line.trim().split(/\s+/u))
      .map(([pid, ppid, comm]) => ({ pid: Number(pid), ppid: Number(ppid), comm: comm ?? '' }));
    const parent = table.find((row) => row.pid === Number(listener))?.ppid;
    return table.filter((row) => row.ppid === parent && row.comm.endsWith('workerd')).map((row) => row.pid);
  } catch {
    return [];
  }
}

/** Their CPU time (user + system), in milliseconds. */
export function cpuMs(pids: readonly number[]): number {
  if (pids.length === 0) return 0;
  const out = execFileSync('ps', ['-o', 'time=', '-p', pids.join(',')], { encoding: 'utf8' });
  return out
    .trim()
    .split('\n')
    .reduce((sum, line) => {
      // [[dd-]hh:]mm:ss.cc
      const parts = line.trim().split(':').map(Number);
      const seconds = parts.reduce((total, part) => total * 60 + part, 0);
      return sum + seconds * 1000;
    }, 0);
}

const Targets = z.array(z.looseObject({ id: z.string(), webSocketDebuggerUrl: z.string() }));

/** workerd's own inspector for the user Worker (`core:user:…`), on one of its processes' listening ports. */
export async function inspectorUrl(pids: readonly number[]): Promise<string | undefined> {
  for (const pid of pids) {
    let ports: string[];
    try {
      const out = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], {
        encoding: 'utf8',
      });
      ports = out
        .split('\n')
        .filter((line) => line.startsWith('n127.0.0.1:'))
        .map((line) => line.slice('n127.0.0.1:'.length));
    } catch {
      continue;
    }
    for (const port of ports) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1000) });
        const targets = Targets.safeParse(await response.json());
        const user = targets.success ? targets.data.find((target) => target.id.startsWith('core:user:')) : undefined;
        if (user !== undefined) return user.webSocketDebuggerUrl;
      } catch {
        // Not an inspector.
      }
    }
  }
  return undefined;
}
