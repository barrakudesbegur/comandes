/**
 * The Worker's configuration, parsed with zod: the environment, the code-signing certificate and key id the phones
 * of that environment trust, and the publish token.
 *
 * The certificates are the app's own files (apps/member/certs/), bundled as text by wrangler.jsonc's `.pem` rule, so
 * the Worker and the builds can't disagree on them. `staging` serves prova builds (the preview certificate),
 * `production` production builds. `local` (wrangler dev and the tests) uses the preview certificate unless
 * SIGNING_CERTIFICATE gives another: only `local` honours that override, so a stray variable can't change what a
 * live environment trusts.
 */
import { z } from 'zod';

import previewCertificate from '../../member/certs/preview/certificate.pem';
import productionCertificate from '../../member/certs/production/certificate.pem';

/** A publish token shorter than this is treated as missing: publishing is off (503 on /admin/*). */
export const MIN_PUBLISH_TOKEN_LENGTH = 32;

const Vars = z.object({
  ENVIRONMENT: z.enum(['local', 'staging', 'production']),
  SIGNING_KEY_ID: z.string().regex(/^[\w.-]{1,64}$/u),
  PUBLISH_TOKEN: z.string().optional(),
  SIGNING_CERTIFICATE: z.string().optional(),
});

export type Environment = z.infer<typeof Vars>['ENVIRONMENT'];

export interface Config {
  readonly environment: Environment;
  /** The PEM certificate whose key must have signed every manifest and directive. */
  readonly certificate: string;
  /** The `keyid` every `expo-signature` must name (the app's `codeSigningMetadata.keyid`). */
  readonly keyId: string;
  /** `undefined`: publishing is off (PUBLISH_TOKEN unset, empty or too short). */
  readonly publishToken: string | undefined;
}

export function certificateFor(environment: Environment, override: string | undefined): string {
  switch (environment) {
    case 'production':
      return productionCertificate;
    case 'staging':
      return previewCertificate;
    case 'local':
      return override ?? previewCertificate;
  }
}

/** Parses the vars and secrets. Throws on a broken deploy configuration (a 500, logged). */
export function configFrom(env: Env): Config {
  const vars = Vars.parse(env);
  const token = vars.PUBLISH_TOKEN?.trim();
  return {
    environment: vars.ENVIRONMENT,
    certificate: certificateFor(vars.ENVIRONMENT, vars.SIGNING_CERTIFICATE),
    keyId: vars.SIGNING_KEY_ID,
    publishToken: token !== undefined && token.length >= MIN_PUBLISH_TOKEN_LENGTH ? token : undefined,
  };
}
