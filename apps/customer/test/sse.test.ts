import { describe, expect, it } from 'vitest';

import { backoffDelay, createSseParser } from '../src/lib/api/sse.ts';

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
