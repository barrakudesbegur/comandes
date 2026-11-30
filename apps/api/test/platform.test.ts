import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { config } from '../src/env.ts';
import { call, field } from './helpers.ts';

describe('the Worker', () => {
  it('answers GET /v1/health with a request id and security headers', async () => {
    const result = await call('/health');
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ status: 'ok', version: '1.0.0' });
    expect(result.headers.get('comandes-request-id')).toMatch(/^req_/u);
    expect(result.headers.get('x-content-type-options')).toBe('nosniff');
    expect(result.headers.get('strict-transport-security')).toContain('max-age=');
    expect(result.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('answers unknown paths with a problem+json 404', async () => {
    const result = await call('/nothing-here');
    expect(result.status).toBe(404);
    expect(result.headers.get('content-type')).toBe('application/problem+json');
    expect(field(result.body, 'code')).toBe('notFound');
    expect(field(result.body, 'type')).toBe('https://comandes.barrakudesbegur.org/problems/not-found');
    expect(field(result.body, 'requestId')).toMatch(/^req_/u);
  });

  it('serves the OpenAPI document and its docs', async () => {
    const spec = await call('/openapi.json');
    expect(spec.status).toBe(200);
    expect(field(spec.body, 'openapi')).toBe('3.1.1');
    expect(field(spec.body, 'servers', 0, 'url')).toBe('http://localhost:8787/v1');
    const docs = await call('/docs');
    expect(docs.status).toBe(200);
    expect(String(docs.body)).toContain('@scalar/api-reference@');
    // A pinned file, checked by the browser with Subresource Integrity, and the only script the CSP lets in.
    expect(String(docs.body)).toMatch(/integrity="sha384-[\w+/=]+" crossorigin="anonymous"/u);
    const csp = docs.headers.get('content-security-policy') ?? '';
    const scripts = /script-src [^;]*/u.exec(csp)?.[0] ?? '';
    expect(scripts).toContain('/dist/browser/standalone.js');
    expect(`${scripts} `).not.toContain('https://cdn.jsdelivr.net ');
  });

  it('turns the dev login on only for a local Worker on a localhost origin', () => {
    expect(config(env).devLogin).toBe(true);
    expect(config({ ...env, PUBLIC_ORIGIN: 'https://comandes.barrakudesbegur.org' }).devLogin).toBe(false);
    expect(config({ ...env, ENVIRONMENT: 'staging' }).devLogin).toBe(false);
  });

  it('answers a validation error with its issues', async () => {
    const result = await call('/auth/dev-session', { method: 'POST', json: { email: 'not an email' } });
    expect(result.status).toBe(400);
    expect(field(result.body, 'code')).toBe('validation');
  });
});
