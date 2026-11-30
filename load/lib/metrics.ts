/**
 * What a load run measures: each operation's latency and outcome, the fan-out delays per channel, and the request
 * rate per minute. Everything stays in memory (a night is a few thousand requests) and is summarised at the end.
 */

export type Outcome = 'ok' | 'expected' | 'error';

interface OpRecord {
  readonly latencies: number[];
  ok: number;
  /** Problems a real night produces too: sold out, a price that just changed, a race lost to another member. */
  readonly expected: Map<string, number>;
  readonly errors: Map<string, number>;
}

export interface Percentiles {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export function percentiles(values: readonly number[]): Percentiles {
  if (values.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) ?? 0 };
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

export class Metrics {
  readonly #ops = new Map<string, OpRecord>();
  readonly #fanout = new Map<string, number[]>();
  readonly #counters = new Map<string, number>();
  readonly #perMinute = new Map<number, number>();
  readonly #errorSamples: string[] = [];
  #startedAt = Date.now();

  /** Starts afresh (the night, after the setup): forgets everything recorded so far. */
  start(): void {
    this.#startedAt = Date.now();
    this.#perMinute.clear();
    this.#ops.clear();
    this.#fanout.clear();
    this.#counters.clear();
    this.#errorSamples.length = 0;
  }

  record(op: string, ms: number, outcome: Outcome, code = ''): void {
    let record = this.#ops.get(op);
    if (record === undefined) {
      record = { latencies: [], ok: 0, expected: new Map(), errors: new Map() };
      this.#ops.set(op, record);
    }
    record.latencies.push(ms);
    if (outcome === 'ok') record.ok += 1;
    else if (outcome === 'expected') bump(record.expected, code);
    else bump(record.errors, code);
    const minute = Math.floor((Date.now() - this.#startedAt) / 60_000);
    this.#perMinute.set(minute, (this.#perMinute.get(minute) ?? 0) + 1);
  }

  /** Keeps the first few unexpected errors whole, for the report. */
  sampleError(line: string): void {
    if (this.#errorSamples.length < 12) this.#errorSamples.push(line.slice(0, 400));
  }

  fanout(channel: string, ms: number): void {
    let list = this.#fanout.get(channel);
    if (list === undefined) {
      list = [];
      this.#fanout.set(channel, list);
    }
    list.push(ms);
  }

  count(name: string, by = 1): void {
    this.#counters.set(name, (this.#counters.get(name) ?? 0) + by);
  }

  counter(name: string): number {
    return this.#counters.get(name) ?? 0;
  }

  summary() {
    const ops = [...this.#ops.entries()]
      .map(([op, record]) => ({
        op,
        ...percentiles(record.latencies),
        ok: record.ok,
        expected: Object.fromEntries(record.expected),
        errors: Object.fromEntries(record.errors),
      }))
      .sort((a, b) => a.op.localeCompare(b.op));
    const fanout = Object.fromEntries(
      [...this.#fanout.entries()].map(([channel, list]) => [channel, percentiles(list)]),
    );
    const minutes = [...this.#perMinute.values()];
    return {
      ops,
      fanout,
      counters: Object.fromEntries([...this.#counters.entries()].sort(([a], [b]) => a.localeCompare(b))),
      requestsPerMinute: { peak: Math.max(0, ...minutes), mean: minutes.length === 0 ? 0 : avg(minutes) },
      errorSamples: this.#errorSamples,
    };
  }
}

function avg(values: readonly number[]): number {
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}
