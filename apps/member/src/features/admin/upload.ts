import { Platform } from 'react-native';

import { ApiError, apiBase, transport } from '@/api';
import { readTokens } from '@/auth/tokens';
import { usingFake } from '@/features/manage/data/backend';

import { illustrationKey } from './format.ts';

/**
 * Uploading an illustration (`PUT /v1/illustrations/{key}`, outside the contract: the raw file is the body). Admins
 * only. The web build sends its session cookie with `Comandes-CSRF: 1`; native builds send the bearer token. The
 * product then names it by its key (`illustrationKey`) when it's saved, and that save takes the new drawing to every
 * menu that isn't closed.
 *
 * The key carries the file's hash (`cervesa-canya.3f9a1c0b7d22.svg`, see `uploadKey`), which the API checks: a new
 * drawing is a new key, so no phone keeps an old one under it.
 *
 * Picking a file is the web's `<input type="file">`: admin is used on a laptop. Native builds show a hint instead.
 */
export const MAX_ILLUSTRATION_BYTES = 2 * 1024 * 1024;
export const canPickFiles = Platform.OS === 'web' && typeof document !== 'undefined';

/** Opens the file picker. Resolves with the file, or `null` if the admin closed it. */
export function pickIllustrationFile(): Promise<File | null> {
  if (!canPickFiles) return Promise.resolve(null);
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/svg+xml,image/png,image/webp';
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null);
    });
    input.addEventListener('cancel', () => {
      resolve(null);
    });
    input.click();
  });
}

/**
 * The key a picked file is uploaded under: a name from `parts`, and the SHA-256 of its bytes (Web Crypto: picking
 * files is web-only). Undefined for a file that isn't an SVG, PNG or WebP.
 */
export async function uploadKey(
  parts: readonly string[],
  file: Blob & { readonly name: string },
): Promise<string | undefined> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return illustrationKey(parts, file.name, digest);
}

function mediaTypeOf(key: string): string {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/svg+xml';
}

export async function uploadIllustration(key: string, file: Blob): Promise<void> {
  if (usingFake) return;
  const headers: Record<string, string> = { 'content-type': file.type === '' ? mediaTypeOf(key) : file.type };
  if (transport === 'cookie') {
    headers['comandes-csrf'] = '1';
  } else {
    const tokens = readTokens();
    if (tokens !== null) headers['authorization'] = `Bearer ${tokens.accessToken}`;
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase}/illustrations/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers,
      body: file,
      credentials: transport === 'cookie' ? 'include' : 'omit',
    });
  } catch (cause) {
    throw new ApiError('network', 'No connection', { cause });
  }
  if (!response.ok) {
    throw new ApiError('unexpected', `Upload failed with ${String(response.status)}`, { status: response.status });
  }
}

/** A URL to show a picked file before it's saved: an object URL on the web. */
export function previewUrl(file: Blob): string | undefined {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined;
}
