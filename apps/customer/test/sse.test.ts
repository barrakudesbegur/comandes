import { describe, expect, it, vi } from 'vitest';

import { backoffDelay, createSseParser, openStream } from '../src/lib/api/sse.ts';

describe('the SSE parser', () => {
  it('reads messages split anywhere across chunks, with CRLF line ends', () => {
    const parser = createSseParser();
    const text =
      'retry: 1500\r\n\r\n: keep-alive\r\nid: 41\r\ndata: {"a":\r\ndata: 1}\r\n\r\nid: 42\nevent: ping\ndata: x\n\n';
    // One character at a time (the text is ASCII), the worst chunking a network can do.
    const messages = Array.from({ length: text.length }, (_, i) => text.charAt(i)).flatMap((char) => parser.push(char));
    expect(messages).toEqual([
      { id: '41', event: 'message', data: '{"a":\n1}' },
      { id: '42', event: 'ping', data: 'x' },
    ]);
    expect(parser.retry).toBe(1500);
    expect(parser.lastEventId).toBe('42');
  });

  it('keeps the last id for messages without one, and starts from the one it resumes from', () => {
    const parser = createSseParser('7');
    expect(parser.push('data: a\n\ndata: b\n\n')).toEqual([
      { id: '7', event: 'message', data: 'a' },
      { id: '7', event: 'message', data: 'b' },
    ]);
  });

  it('ignores comments and messages without data', () => {
    expect(createSseParser().push(': hi\n\nevent: x\n\n')).toEqual([]);
  });
});

describe('reconnecting', () => {
  it('backs off exponentially up to 30 s, with jitter', () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const delay = backoffDelay(attempt);
      const base = Math.min(30_000, 1000 * 2 ** attempt);
      expect(delay).toBeGreaterThanOrEqual(base * 0.7 - 1);
      expect(delay).toBeLessThanOrEqual(base * 1.3 + 1);
    }
  });
});

describe('openStream', () => {
  it('reconnects a stream that went quiet once the page is shown again, from the last id', async () => {
    const encoder = new TextEncoder();
    const requests: Headers[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requests.push(new Headers(init?.headers));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('id: 5\ndata: {}\n\n'));
          init?.signal?.addEventListener('abort', () => {
            controller.error(new Error('aborted'));
          });
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const messages: string[] = [];
      const handle = openStream({
        url: 'https://api.test/stream',
        onMessage: (message) => messages.push(message.id ?? ''),
      });
      await vi.waitFor(() => {
        expect(messages).toEqual(['5']);
      });
      // Shown again soon: nothing to do.
      document.dispatchEvent(new Event('visibilitychange'));
      expect(requests).toHaveLength(1);
      // Shown again after a long sleep: a fresh stream, resuming after what it had.
      vi.setSystemTime(Date.now() + 60_000);
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => {
        expect(requests).toHaveLength(2);
      });
      expect(requests[1]?.get('last-event-id')).toBe('5');
      handle.close();
    } finally {
      vi.useRealTimers();
      globalThis.fetch = realFetch;
    }
  });
});
