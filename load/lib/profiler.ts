import { z } from 'zod';

/**
 * The Worker's own CPU time, from V8's sampling profiler over workerd's own inspector (`inspectorUrl` in server.ts
 * finds it; wrangler's proxy on `--inspector-port` doesn't pass the Profiler domain through reliably). Locally the
 * Worker and its Durable Object run in one isolate, so this is the JavaScript both run: what Workers bill as CPU
 * time, without the local runtime's own work (the dev proxy, local D1, the observability capture).
 */

const ProfileNode = z.looseObject({
  id: z.int(),
  callFrame: z.looseObject({ functionName: z.string(), url: z.string() }),
});
const Profile = z.looseObject({
  nodes: z.array(ProfileNode),
  samples: z.array(z.int()),
  timeDeltas: z.array(z.int()),
});
const Reply = z.looseObject({
  id: z.int().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

export interface CpuSample {
  /**
   * Milliseconds the isolate spent running anything but `(idle)`. Each sample counts for the time since the one
   * before, capped at twice the sampling interval: the isolate isn't sampled while it sits unused, so the first
   * sample after a pause would otherwise carry the whole pause.
   */
  readonly busyMs: number;
  readonly wallMs: number;
  /** Where the time went, by script (`(program)`, `(garbage collector)`, the bundle…), in ms. */
  readonly byUrl: Readonly<Record<string, number>>;
}

export class Profiler {
  readonly #ws: WebSocket;
  readonly #waiting = new Map<number, (reply: z.output<typeof Reply>) => void>();
  #next = 1;
  #startedAt = 0;
  #intervalUs = 1000;

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      const reply = Reply.safeParse(JSON.parse(event.data));
      // workerd's answers repeat the command's `method` (and a void command's answer has no `result`).
      if (!reply.success || reply.data.id === undefined) return;
      this.#waiting.get(reply.data.id)?.(reply.data);
      this.#waiting.delete(reply.data.id);
    });
  }

  /**
   * Connects to the inspector, or answers undefined when there's none. A session sometimes gets no answer at first
   * (workerd's inspector serves one session at a time, and wrangler keeps its own): it tries again a few times.
   */
  static async connect(url: string, attempts = 4): Promise<Profiler | undefined> {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      let ws: WebSocket | undefined;
      try {
        const socket = new WebSocket(url);
        ws = socket;
        await new Promise<void>((resolve, reject) => {
          socket.addEventListener('open', () => {
            resolve();
          });
          socket.addEventListener('error', () => {
            reject(new Error(`No inspector at ${url}`));
          });
        });
        const profiler = new Profiler(socket);
        await profiler.#send('Profiler.enable', {}, 8000);
        return profiler;
      } catch (error) {
        ws?.close();
        process.stderr.write(`No CPU profile yet (attempt ${String(attempt)}): ${String(error)}\n`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    return undefined;
  }

  #send(method: string, params: object = {}, timeoutMs = 30_000): Promise<unknown> {
    const id = this.#next;
    this.#next += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new Error(`${method}: no answer`));
      }, timeoutMs);
      this.#waiting.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.error === undefined) resolve(reply.result);
        else reject(new Error(`${method}: ${JSON.stringify(reply.error)}`));
      });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Starts sampling every `intervalUs` microseconds (finer costs the server more). */
  async start(intervalUs = 1000): Promise<void> {
    this.#intervalUs = intervalUs;
    await this.#send('Profiler.setSamplingInterval', { interval: intervalUs });
    await this.#send('Profiler.start');
    this.#startedAt = performance.now();
  }

  async stop(): Promise<CpuSample> {
    const result = z.looseObject({ profile: Profile }).parse(await this.#send('Profiler.stop'));
    const wallMs = performance.now() - this.#startedAt;
    const { nodes, samples, timeDeltas } = result.profile;
    const urlOf = new Map(
      nodes.map((node) => {
        const { functionName, url } = node.callFrame;
        return [node.id, url === '' ? functionName : (url.split('/').at(-1) ?? url)];
      }),
    );
    const byUrl: Record<string, number> = {};
    let busyUs = 0;
    samples.forEach((nodeId, index) => {
      const delta = Math.min(timeDeltas[index] ?? 0, 2 * this.#intervalUs);
      const where = urlOf.get(nodeId) ?? '?';
      byUrl[where] = (byUrl[where] ?? 0) + delta / 1000;
      if (where !== '(idle)') busyUs += delta;
    });
    return { busyMs: busyUs / 1000, wallMs, byUrl };
  }

  close(): void {
    this.#ws.close();
  }
}
