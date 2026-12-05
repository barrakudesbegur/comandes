/**
 * What the update Worker stores in R2, and the bodies its admin endpoints take (docs/plan-expo-cloud.md › The update
 * Worker's API, ADR 0016). Shared by the Worker (`apps/updates`) and the release scripts (`scripts/member/`), so both
 * sides read and write the same shapes. Plain zod, no Workers types: Node imports it too.
 */
import { z } from 'zod';

export const Platform = z.enum(['ios', 'android']);
export type Platform = z.infer<typeof Platform>;

/** A file's SHA-256, base64url without padding: how Expo's protocol names assets (`hash`). */
export const AssetHash = z.string().regex(/^[\w-]{43}$/u);
export type AssetHash = z.infer<typeof AssetHash>;

/** An update id: a UUID, always lower case (the client sends `Expo-Current-Update-ID` lower-cased). */
export const UpdateId = z
  .uuid()
  .transform((id) => id.toLowerCase())
  .pipe(z.string());
export type UpdateId = z.infer<typeof UpdateId>;

/** A runtime version: the `fingerprint` policy's hex hash, or anything path-safe. */
export const RuntimeVersion = z.string().regex(/^[\w.-]{1,128}$/u);
export type RuntimeVersion = z.infer<typeof RuntimeVersion>;

/**
 * The `expo-signature` header value, an RFC 8941 dictionary: `sig="<base64 RSA-SHA256 of the exact body>",
 * keyid="<key id>"`. The key id names the certificate in the build (`preview-2026`, `production-2026`).
 */
export const Signature = z.string().regex(/^sig="[A-Za-z0-9+/=]+", keyid="[\w.-]+"$/u);
export type Signature = z.infer<typeof Signature>;

/**
 * One published update, at `updates/<platform>/<runtime>/<id>.json`. `manifest` is the exact JSON string that was
 * signed: the Worker serves it byte for byte and never re-serialises it. `assetHashes` lists every asset the manifest
 * names, launch asset included, so the Worker can check they're all uploaded.
 */
export const UpdateRecord = z.object({
  id: UpdateId,
  platform: Platform,
  runtimeVersion: RuntimeVersion,
  createdAt: z.iso.datetime(),
  manifest: z.string().min(2),
  signature: Signature,
  launchAssetHash: AssetHash,
  assetHashes: z.array(AssetHash).min(1),
  message: z.string().max(1000),
  gitCommit: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/u)
    .optional(),
});
export type UpdateRecord = z.infer<typeof UpdateRecord>;

/**
 * A build's embedded update, at `embedded/<platform>/<runtime>/<id>.json`: the bundle inside the binary, kept as the
 * base for patches to phones that still run it. Recorded by the build script after the store accepted the binary.
 */
export const EmbeddedRecord = z.object({
  id: UpdateId,
  platform: Platform,
  runtimeVersion: RuntimeVersion,
  launchAssetHash: AssetHash,
  buildNumber: z.int().positive(),
  recordedAt: z.iso.datetime(),
});
export type EmbeddedRecord = z.infer<typeof EmbeddedRecord>;

/**
 * What phones on one platform and runtime get, at `pointers/<platform>/<runtime>.json`. Written last when publishing,
 * in one PUT, so a phone never sees a half-published update. `rollBackToEmbedded` carries its signed directive body
 * (`{"type":"rollBackToEmbedded","parameters":{"commitTime":"…"}}`) and signature.
 */
export const Pointer = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('update'), updateId: UpdateId }),
  z.object({ kind: z.literal('rollBackToEmbedded'), directive: z.string().min(2), signature: Signature }),
]);
export type Pointer = z.infer<typeof Pointer>;

/** `launch/<updateId>.json`: an update's (or an embedded update's) launch asset, to find a patch's base. */
export const LaunchIndex = z.object({ launchAssetHash: AssetHash });
export type LaunchIndex = z.infer<typeof LaunchIndex>;

/** One phone's last check (`GET /admin/clients`). `clientId` is `EAS-Client-ID`, a random per-install id. */
export const ClientRow = z.object({
  clientId: z.string(),
  platform: Platform,
  runtimeVersion: RuntimeVersion,
  currentUpdateId: z.string().nullable(),
  embeddedUpdateId: z.string().nullable(),
  recentFailedUpdateIds: z.array(z.string()),
  lastSeen: z.iso.datetime(),
});
export type ClientRow = z.infer<typeof ClientRow>;

/** R2 keys. */
export const keys = {
  asset: (hash: AssetHash) => `assets/${hash}`,
  update: (platform: Platform, runtime: RuntimeVersion, id: UpdateId) => `updates/${platform}/${runtime}/${id}.json`,
  updatesPrefix: (platform: Platform, runtime: RuntimeVersion) => `updates/${platform}/${runtime}/`,
  embedded: (platform: Platform, runtime: RuntimeVersion, id: UpdateId) => `embedded/${platform}/${runtime}/${id}.json`,
  embeddedPrefix: (platform: Platform, runtime: RuntimeVersion) => `embedded/${platform}/${runtime}/`,
  launch: (id: UpdateId) => `launch/${id}.json`,
  patch: (from: AssetHash, to: AssetHash) => `patches/${from}/${to}`,
  pointer: (platform: Platform, runtime: RuntimeVersion) => `pointers/${platform}/${runtime}.json`,
} as const;
