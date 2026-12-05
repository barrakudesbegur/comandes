/**
 * Checking `expo-signature` against the environment's code-signing certificate, the way the phones do.
 *
 * The certificate is the PEM X.509 file the app is built with (apps/member/certs/). WebCrypto can't read X.509, only
 * the public key inside it (SubjectPublicKeyInfo, "spki"), so this walks the certificate's DER just far enough to
 * cut that field out: Certificate → tbsCertificate → [version], serialNumber, signature, issuer, validity, subject,
 * subjectPublicKeyInfo (RFC 5280 § 4.1). No dependency: a dozen lines of TLV reading, tested against the committed
 * certificates and a test certificate built from scratch. Nothing else in the certificate is trusted or needed
 * (the phones check its validity dates; the Worker only stops unsigned code from being published).
 *
 * The algorithm is Expo's only one, `rsa-v1_5-sha256`: RSASSA-PKCS1-v1_5 with SHA-256 over the exact bytes served.
 */
import { fromBase64 } from './http.ts';

export class CertificateError extends Error {
  override readonly name = 'CertificateError';
}

interface Tlv {
  readonly tag: number;
  readonly start: number;
  readonly contentStart: number;
  readonly end: number;
}

/** One DER tag-length-value at `offset` (single-byte tags and definite lengths only: what X.509 uses). */
function readTlv(der: Uint8Array, offset: number, within: number): Tlv {
  const tag = der[offset];
  const first = der[offset + 1];
  if (tag === undefined || first === undefined) throw new CertificateError('Truncated DER.');
  if ((tag & 0x1f) === 0x1f) throw new CertificateError('Multi-byte DER tags are not supported.');
  let contentStart = offset + 2;
  let length = first;
  if (first >= 0x80) {
    const count = first & 0x7f;
    if (count === 0 || count > 4) throw new CertificateError('Indefinite or oversized DER length.');
    length = 0;
    for (let i = 0; i < count; i++) {
      const byte = der[contentStart + i];
      if (byte === undefined) throw new CertificateError('Truncated DER length.');
      length = length * 256 + byte;
    }
    contentStart += count;
  }
  const end = contentStart + length;
  if (end > within) throw new CertificateError('DER value runs past its parent.');
  return { tag, start: offset, contentStart, end };
}

const SEQUENCE = 0x30;
const INTEGER = 0x02;
const VERSION = 0xa0; // [0] EXPLICIT

/** The DER of a PEM block of the given label (`CERTIFICATE`). Exactly one block is allowed. */
export function pemToDer(pem: string, label: string): Uint8Array<ArrayBuffer> {
  const pattern = new RegExp(`-----BEGIN ${label}-----([A-Za-z0-9+/=\\s]+)-----END ${label}-----`, 'gu');
  const blocks = [...pem.matchAll(pattern)];
  const body = blocks[0]?.[1];
  if (blocks.length !== 1 || body === undefined) throw new CertificateError(`Expected one PEM ${label} block.`);
  const der = fromBase64(body.replace(/\s+/gu, ''));
  if (der === undefined || der.length === 0) throw new CertificateError('The PEM body is not base64.');
  return der;
}

/** The certificate's SubjectPublicKeyInfo, as DER (what `importKey('spki', …)` takes). */
export function spkiFromCertificate(pem: string): Uint8Array<ArrayBuffer> {
  const der = pemToDer(pem, 'CERTIFICATE');
  const certificate = readTlv(der, 0, der.length);
  if (certificate.tag !== SEQUENCE || certificate.end !== der.length) throw new CertificateError('Not a certificate.');
  const tbs = readTlv(der, certificate.contentStart, certificate.end);
  if (tbs.tag !== SEQUENCE) throw new CertificateError('No tbsCertificate.');

  let offset = tbs.contentStart;
  if (readTlv(der, offset, tbs.end).tag === VERSION) offset = readTlv(der, offset, tbs.end).end;
  // serialNumber, signature (AlgorithmIdentifier), issuer, validity, subject.
  for (const tag of [INTEGER, SEQUENCE, SEQUENCE, SEQUENCE, SEQUENCE]) {
    const field = readTlv(der, offset, tbs.end);
    if (field.tag !== tag) throw new CertificateError('Unexpected field in tbsCertificate.');
    offset = field.end;
  }
  const spki = readTlv(der, offset, tbs.end);
  if (spki.tag !== SEQUENCE) throw new CertificateError('No subjectPublicKeyInfo.');
  return der.slice(spki.start, spki.end);
}

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

/** Imported keys, per certificate: the certificate never changes within a deploy. */
const keys = new Map<string, Promise<CryptoKey>>();

/** The certificate's RSA public key, for verifying (cached per isolate). */
export function verifyingKey(certificatePem: string): Promise<CryptoKey> {
  let key = keys.get(certificatePem);
  if (key === undefined) {
    key = (async () =>
      crypto.subtle.importKey('spki', spkiFromCertificate(certificatePem), ALGORITHM, false, ['verify']))();
    keys.set(certificatePem, key);
    // A bad certificate shouldn't stay cached as a rejected promise forever.
    key.catch(() => keys.delete(certificatePem));
  }
  return key;
}

/** `sig="<base64>", keyid="<id>"`: the form records.ts › Signature allows (alg defaults to rsa-v1_5-sha256). */
const SIGNATURE_HEADER = /^sig="([A-Za-z0-9+/=]+)", keyid="([\w.-]+)"$/u;

export type SignatureCheck = { readonly ok: true } | { readonly ok: false; readonly reason: SignatureFailure };
export type SignatureFailure = 'malformedSignature' | 'wrongKeyId' | 'badSignature';

/**
 * Whether `signatureHeader` signs `body` (its UTF-8 bytes, exactly as served) with the certificate's key, under
 * `keyId`. The phone does the same check, and refuses the update if it fails.
 */
export async function checkSignature(
  certificatePem: string,
  keyId: string,
  body: string,
  signatureHeader: string,
): Promise<SignatureCheck> {
  const match = SIGNATURE_HEADER.exec(signatureHeader);
  const signature = match?.[1] === undefined ? undefined : fromBase64(match[1]);
  if (match === null || signature === undefined) return { ok: false, reason: 'malformedSignature' };
  if (match[2] !== keyId) return { ok: false, reason: 'wrongKeyId' };
  const valid = await crypto.subtle.verify(
    ALGORITHM.name,
    await verifyingKey(certificatePem),
    signature,
    new TextEncoder().encode(body),
  );
  return valid ? { ok: true } : { ok: false, reason: 'badSignature' };
}
