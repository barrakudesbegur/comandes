import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import previewCertificate from '../../member/certs/preview/certificate.pem';
import productionCertificate from '../../member/certs/production/certificate.pem';
import { CertificateError, checkSignature, pemToDer, spkiFromCertificate, verifyingKey } from '../src/certificate.ts';
import { certificateFor, configFrom } from '../src/env.ts';
import { base64, readCapped } from '../src/http.ts';
import { acceptsBsdiff } from '../src/phones.ts';
import { multipart, parseStringList } from '../src/protocol.ts';
import { makeSigner, parseMultipart, partName, signer } from './fixtures.ts';

describe('the certificate', () => {
  it('reads the RSA-2048 public key out of both committed certificates', async () => {
    for (const pem of [previewCertificate, productionCertificate]) {
      const jwk = await crypto.subtle.exportKey(
        'jwk',
        await crypto.subtle.importKey(
          'spki',
          spkiFromCertificate(pem),
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          true,
          ['verify'],
        ),
      );
      if (jwk instanceof ArrayBuffer) throw new Error('jwk exports as an object.');
      expect(jwk.kty).toBe('RSA');
      expect(jwk.e).toBe('AQAB');
      // 2048 bits: 256 bytes of modulus, 342 base64url characters.
      expect(jwk.n).toHaveLength(342);
    }
    expect(previewCertificate).not.toBe(productionCertificate);
  });

  it('reads certificates with and without the version field', async () => {
    const v1 = await makeSigner('v1-key', { v1: true });
    const body = '{"id":"x"}';
    expect(await checkSignature(v1.certificate, 'v1-key', body, await v1.sign(body))).toEqual({ ok: true });
    expect(await checkSignature(signer.certificate, signer.keyId, body, await signer.sign(body))).toEqual({ ok: true });
  });

  it('refuses what isn’t one certificate', async () => {
    expect(() => spkiFromCertificate('not a pem')).toThrow(CertificateError);
    expect(() => spkiFromCertificate(previewCertificate + productionCertificate)).toThrow(CertificateError);
    expect(() => spkiFromCertificate('-----BEGIN CERTIFICATE-----\nMAA=\n-----END CERTIFICATE-----')).toThrow(
      CertificateError,
    );
    const der = pemToDer(signer.certificate, 'CERTIFICATE');
    const truncated = `-----BEGIN CERTIFICATE-----\n${base64(der.subarray(0, der.length - 10))}\n-----END CERTIFICATE-----`;
    await expect(verifyingKey(truncated)).rejects.toThrow(CertificateError);
  });

  it('accepts only the right key, the right key id and the exact bytes', async () => {
    const body = '{"id":"7b0c1a52-3f1e-4b8e-9d55-1f0b6c1e2a33","runtimeVersion":"abc"}';
    const good = await signer.sign(body);
    expect(await checkSignature(signer.certificate, signer.keyId, body, good)).toEqual({ ok: true });

    const stranger = await makeSigner(signer.keyId);
    expect(await checkSignature(signer.certificate, signer.keyId, body, await stranger.sign(body))).toEqual({
      ok: false,
      reason: 'badSignature',
    });
    expect(await checkSignature(signer.certificate, 'production-2026', body, good)).toEqual({
      ok: false,
      reason: 'wrongKeyId',
    });
    expect(await checkSignature(signer.certificate, signer.keyId, `${body} `, good)).toEqual({
      ok: false,
      reason: 'badSignature',
    });
    expect(await checkSignature(signer.certificate, signer.keyId, body, 'sig="%%", keyid="test-2026"')).toEqual({
      ok: false,
      reason: 'malformedSignature',
    });
    expect(await checkSignature(signer.certificate, signer.keyId, body, 'sig="abc"')).toEqual({
      ok: false,
      reason: 'malformedSignature',
    });
  });
});

describe('the configuration', () => {
  it('trusts the preview certificate on staging and the production one on production', () => {
    expect(certificateFor('staging', undefined)).toBe(previewCertificate);
    expect(certificateFor('production', undefined)).toBe(productionCertificate);
    expect(certificateFor('local', undefined)).toBe(previewCertificate);
  });

  it('lets only local swap the certificate', () => {
    expect(certificateFor('local', signer.certificate)).toBe(signer.certificate);
    expect(certificateFor('staging', signer.certificate)).toBe(previewCertificate);
    expect(certificateFor('production', signer.certificate)).toBe(productionCertificate);
  });

  it('turns admin off without a long enough publish token', () => {
    const { PUBLISH_TOKEN: _, ...rest } = env;
    const config = (token: string | undefined): string | undefined =>
      configFrom({
        ...rest,
        ENVIRONMENT: 'production',
        SIGNING_KEY_ID: 'production-2026',
        ...(token === undefined ? {} : { PUBLISH_TOKEN: token }),
      }).publishToken;
    expect(config(undefined)).toBeUndefined();
    expect(config('short')).toBeUndefined();
    expect(config('x'.repeat(32))).toBe('x'.repeat(32));
  });
});

describe('the protocol helpers', () => {
  it('reads the client’s RFC 8941 list of failed update ids', () => {
    expect(parseStringList('')).toEqual([]);
    expect(parseStringList('"a"')).toEqual(['a']);
    expect(parseStringList('"a", "b",\t"c"')).toEqual(['a', 'b', 'c']);
    expect(parseStringList('"say \\"hi\\" \\\\"')).toEqual(['say "hi" \\']);
    for (const bad of ['a', '"a', '"a",', '"a" "b"', '"a";x=1', '"\\n"', '"é"']) {
      expect(parseStringList(bad)).toBeUndefined();
    }
  });

  it('knows when a phone asks for a bsdiff patch', () => {
    expect(acceptsBsdiff('bsdiff')).toBe(true);
    expect(acceptsBsdiff('gzip, BSDIFF;q=1')).toBe(true);
    expect(acceptsBsdiff('vcdiff')).toBe(false);
    expect(acceptsBsdiff(null)).toBe(false);
  });

  it('writes multipart bodies iOS and Android both read, keeping each body’s bytes', () => {
    const manifest = '{"id":"é ✓","x":"--not-a-boundary"}';
    const { contentType, body } = multipart([
      {
        name: 'manifest',
        contentType: 'application/json; charset=utf-8',
        signature: 'sig="AA==", keyid="k"',
        body: manifest,
      },
      { name: 'extensions', contentType: 'application/json', body: '{}' },
    ]);
    const parts = parseMultipart(contentType, new TextEncoder().encode(body));
    expect(parts.map(partName)).toEqual(['manifest', 'extensions']);
    expect(parts[0]?.headers).toEqual({
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'form-data; name="manifest"',
      'expo-signature': 'sig="AA==", keyid="k"',
    });
    expect(new TextDecoder().decode(parts[0]?.body)).toBe(manifest);
    expect(parts[1]?.headers['expo-signature']).toBeUndefined();
  });

  it('reads a body up to its cap, and refuses one past it', async () => {
    const request = (body: string, headers: HeadersInit = {}): Request =>
      new Request('https://updates.test/', { method: 'PUT', body, headers });
    expect(await readCapped(request('12345'), 5)).toEqual(new TextEncoder().encode('12345'));
    expect(await readCapped(request('123456'), 5)).toBeUndefined();
    expect(await readCapped(request('1', { 'content-length': '6' }), 5)).toBeUndefined();
  });
});
