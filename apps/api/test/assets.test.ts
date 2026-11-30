import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import worker from '../src/index.ts';
import memberWeb from '../src/member-web.ts';
import { ORIGIN } from './helpers.ts';

/**
 * Hashed files (src/http/assets.ts), with a fake ASSETS binding that behaves like Cloudflare's: a known path is its
 * file; any other path is the SPA's index.html with 200, carrying the headers `_headers` gives the requested path.
 */

const INDEX_HTML = '<!doctype html><div id="app"></div>';
const IMMUTABLE = 'public, max-age=31536000, immutable';

interface FakeAssets {
  readonly binding: Fetcher;
  readonly requests: Request[];
}

function fakeAssets(files: Readonly<Record<string, { readonly type: string; readonly body: string }>>): FakeAssets {
  const requests: Request[] = [];
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request);
    const { pathname } = new URL(request.url);
    const headers = new Headers();
    if (pathname.startsWith('/assets/') || pathname.startsWith('/_expo/static/')) {
      headers.set('cache-control', IMMUTABLE);
    }
    const file = files[pathname];
    const etag = file === undefined ? '"index"' : `"${pathname}"`;
    headers.set('etag', etag);
    headers.set('content-type', file?.type ?? 'text/html');
    if (request.headers.get('if-none-match') === etag) {
      return Promise.resolve(new Response(null, { status: 304, headers }));
    }
    const body = request.method === 'HEAD' ? null : (file?.body ?? INDEX_HTML);
    return Promise.resolve(new Response(body, { status: 200, headers }));
  };
  const binding: Fetcher = {
    fetch,
    connect: () => {
      throw new Error('The fake ASSETS has no sockets');
    },
  };
  return { binding, requests };
}

const BUNDLE = { type: 'text/javascript', body: 'console.log("app")' };

async function callWorker(path: string, assets: FakeAssets, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`${ORIGIN}${path}`, init), { ...env, ASSETS: assets.binding }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

/** What the browser and Cloudflare's cache see of a response. */
async function seen(response: Response): Promise<Readonly<Record<string, unknown>>> {
  return {
    status: response.status,
    cacheControl: response.headers.get('cache-control'),
    contentType: response.headers.get('content-type'),
    body: await response.text(),
  };
}

const NOT_FOUND = {
  status: 404,
  cacheControl: 'no-store',
  contentType: 'text/plain; charset=utf-8',
  body: 'Not found\n',
};

describe('the customer app hashed files (/assets/*)', () => {
  it('passes a file through unchanged', async () => {
    const assets = fakeAssets({ '/assets/index-abc.js': BUNDLE });
    const response = await callWorker('/assets/index-abc.js', assets);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript');
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(await response.text()).toBe(BUNDLE.body);
    expect(assets.requests).toHaveLength(1);
  });

  it('answers a missing file 404, never cached, instead of the immutable index.html', async () => {
    const assets = fakeAssets({ '/assets/index-new.js': BUNDLE });
    expect(await seen(await callWorker('/assets/index-old.js', assets))).toEqual(NOT_FOUND);
  });

  it('keeps a 304 for a file, and answers 404 when the 304 was for the fallback', async () => {
    const assets = fakeAssets({ '/assets/index-abc.js': BUNDLE });
    const fresh = await callWorker('/assets/index-abc.js', assets, {
      headers: { 'if-none-match': '"/assets/index-abc.js"' },
    });
    expect(fresh.status).toBe(304);
    // A browser that once got index.html under a bundle's URL asks with index.html's validator.
    const stale = await callWorker('/assets/index-old.js', assets, { headers: { 'if-none-match': '"index"' } });
    expect(await seen(stale)).toEqual(NOT_FOUND);
  });

  it('leaves the API to the API', async () => {
    const assets = fakeAssets({});
    const response = await callWorker('/v1/health', assets);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', version: '1.0.0', openEvents: 0 });
    expect(assets.requests).toHaveLength(0);
  });
});

describe('the member web build hashed files', () => {
  async function callMemberWeb(path: string, assets: FakeAssets): Promise<Response> {
    return memberWeb.fetch(new Request(`https://equip.test${path}`), { ASSETS: assets.binding });
  }

  it('passes Expo bundles and assets through unchanged', async () => {
    const assets = fakeAssets({
      '/_expo/static/js/web/entry-abc.js': BUNDLE,
      '/assets/assets/illustrations/product.abc.svg': { type: 'image/svg+xml', body: '<svg/>' },
    });
    const bundle = await callMemberWeb('/_expo/static/js/web/entry-abc.js', assets);
    expect(bundle.status).toBe(200);
    expect(bundle.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(await bundle.text()).toBe(BUNDLE.body);
    const image = await callMemberWeb('/assets/assets/illustrations/product.abc.svg', assets);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/svg+xml');
  });

  it('answers a missing bundle 404, never cached', async () => {
    const assets = fakeAssets({});
    expect(await seen(await callMemberWeb('/_expo/static/js/web/entry-old.js', assets))).toEqual(NOT_FOUND);
    expect(await seen(await callMemberWeb('/assets/assets/gone.abc.png', assets))).toEqual(NOT_FOUND);
  });

  it('leaves the app routes to the SPA fallback', async () => {
    const assets = fakeAssets({});
    const page = await callMemberWeb('/auth', assets);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe(INDEX_HTML);
  });
});
