import { describe, expect, it } from 'vitest';

import { boundaryOf, buildMultipart, parseMultipart, partName } from '../lib/multipart.ts';

describe('boundaryOf', () => {
  it('reads the boundary, quoted or not', () => {
    expect(boundaryOf('multipart/mixed; boundary=abc123')).toBe('abc123');
    expect(boundaryOf('multipart/mixed; charset=utf-8; boundary="a b:c"')).toBe('a b:c');
    expect(boundaryOf('Multipart/Mixed;boundary=x')).toBe('x');
  });

  it('refuses anything else', () => {
    expect(() => boundaryOf('application/json')).toThrow(/Not multipart\/mixed/u);
    expect(() => boundaryOf('multipart/mixed')).toThrow(/No boundary/u);
  });
});

describe('parseMultipart', () => {
  it('gives each part its headers and exact body', () => {
    const manifest = '{"id":"x","launchAsset":{"url":"https://a/b"}}';
    const body = buildMultipart('BOUNDARY', [
      {
        name: 'manifest',
        headers: { 'content-type': 'application/json', 'expo-signature': 'sig="a", keyid="k"' },
        body: manifest,
      },
      { name: 'extensions', headers: { 'content-type': 'application/json' }, body: '{"assetRequestHeaders":{}}' },
    ]);
    const parts = parseMultipart(body, 'BOUNDARY');
    expect(parts.map(partName)).toStrictEqual(['manifest', 'extensions']);
    expect(parts[0]?.body.toString('utf8')).toBe(manifest);
    expect(parts[0]?.headers.get('expo-signature')).toBe('sig="a", keyid="k"');
    expect(parts[1]?.headers.get('content-type')).toBe('application/json');
  });

  it('keeps line breaks and dashes inside a body', () => {
    const tricky = '{"a":"--BOUNDARY-ish"}\r\n\r\n--not the boundary\r\nend';
    const parts = parseMultipart(buildMultipart('BOUNDARY', [{ name: 'directive', body: tricky }]), 'BOUNDARY');
    expect(parts[0]?.body.toString('utf8')).toBe(tricky);
  });

  it('skips a preamble and reads a part without headers', () => {
    const body = Buffer.from('preamble text\r\n--B\r\n\r\nno headers\r\n--B--\r\nepilogue');
    const parts = parseMultipart(body, 'B');
    expect(parts).toHaveLength(1);
    expect(parts[0]?.headers.size).toBe(0);
    expect(parts[0]?.body.toString('utf8')).toBe('no headers');
  });

  it('reads an empty body', () => {
    expect(parseMultipart(Buffer.from('--B--\r\n'), 'B')).toStrictEqual([]);
  });

  it('throws on malformed bodies', () => {
    expect(() => parseMultipart(Buffer.from('nothing here'), 'B')).toThrow(/no opening boundary/u);
    expect(() => parseMultipart(Buffer.from('--B\r\ncontent-type: x\r\n\r\nbody without end'), 'B')).toThrow(
      /no closing boundary/u,
    );
    expect(() => parseMultipart(Buffer.from('--B\r\nbroken header\r\n\r\nbody\r\n--B--'), 'B')).toThrow(
      /malformed part header/u,
    );
  });
});

describe('partName', () => {
  it('reads form-data and inline names', () => {
    const parts = parseMultipart(
      Buffer.from('--B\r\ncontent-disposition: inline; name=directive\r\n\r\n{}\r\n--B--'),
      'B',
    );
    expect(parts[0] === undefined ? undefined : partName(parts[0])).toBe('directive');
  });
});
