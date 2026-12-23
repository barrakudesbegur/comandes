import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { cents } from '@comandes/domain';

import { app } from '../src/app.ts';
import { config, REDSYS_LIVE_HOSTS, REDSYS_TEST_HOSTS } from '../src/env.ts';
import { monitorMessage, readMonitorAnswer, RedsysApiError, restCall } from '../src/integrations/redsys/client.ts';
import { type FormInput, plainDescription, signedForm } from '../src/integrations/redsys/form.ts';
import { verifiedResult } from '../src/integrations/redsys/notification.ts';
import { payPageCsp, payPageHtml } from '../src/integrations/redsys/pay-page.ts';
import {
  outcomeOf,
  PROBE_V2_ORDER,
  probeBoth,
  probeV2With,
  probeWith,
  redsysPageUrl,
  redsysWith,
  statusOf,
} from '../src/integrations/redsys/payments.ts';
import { newRedsysOrder, newRedsysRef, REDSYS_ORDER_PATTERN, REF_PATTERN } from '../src/integrations/redsys/refs.ts';
import {
  decodeParameters,
  encodeParameters,
  orderKeyV1,
  orderKeyV2,
  sign,
  signSoap,
  verify,
} from '../src/integrations/redsys/signature.ts';
import { call, expectStatus, ORIGIN, text } from './helpers.ts';
import { customerHeaders, customerOrder, fakeStripe, line, PICKUP } from './order-fixtures.ts';
import { flipped, postResult, quietRedsys, REDSYS_TEST, redsysNight, refOf, signedResult } from './redsys-fixtures.ts';
import { MONITOR_ANSWER, MONITOR_ORDER } from './redsys-monitor-fixture.ts';

/**
 * Redsys's pieces (ADR 0017): the config, the signatures against Redsys's own published examples, the form, the query
 * and REST answers, and the raw routes' refusals. The flows are in test/redsys-payments.test.ts.
 */

afterEach(() => {
  vi.restoreAllMocks();
  quietRedsys();
});

const KEY = REDSYS_TEST.secretKey;

function bytesHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const ON = { REDSYS_MERCHANT_CODE: '999008881', REDSYS_TERMINAL: '1', REDSYS_SECRET_KEY: KEY } as const;

/** What `fetch` was called with, as text. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

describe('the config', () => {
  it('turns Redsys on with its three secrets, on the test hosts unless it’s live', () => {
    expect(config({ ...env, ...ON, REDSYS_LIVEMODE: 'false' }).redsys).toEqual({
      merchantCode: '999008881',
      terminal: '1',
      secretKey: KEY,
      sha512Key: KEY,
      livemode: false,
      signatureVersion: 'HMAC_SHA512_V2',
      hosts: REDSYS_TEST_HOSTS,
      bizumRequest: true,
      savedCards: true,
      lowValueExemption: true,
      cardForm: true,
      fake: false,
    });
    // Off unless a var says `on`: the bank allows exemptions per terminal.
    const off: Record<string, string> = { REDSYS_LOW_VALUE_EXEMPTION: 'off' };
    expect(config({ ...env, ...ON, ...off }).redsys?.lowValueExemption).toBe(false);
    const live = config({ ...env, ...ON, REDSYS_TERMINAL: '001', REDSYS_LIVEMODE: 'true' }).redsys;
    expect(live).toMatchObject({ livemode: true, terminal: '001', hosts: REDSYS_LIVE_HOSTS });
  });

  it('leaves it off with a secret missing or disabled, or a malformed one, and never logs a value', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const off = { REDSYS_MERCHANT_CODE: 'disabled', REDSYS_TERMINAL: 'disabled', REDSYS_SECRET_KEY: 'disabled' };
    expect(config({ ...env, ...off }).redsys).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY: 'disabled' }).redsys).toBeUndefined();
    expect(error).toHaveBeenCalledWith('Redsys is off: REDSYS_SECRET_KEY is missing.');
    expect(config({ ...env, ...ON, REDSYS_MERCHANT_CODE: '99900888' }).redsys).toBeUndefined();
    expect(config({ ...env, ...ON, REDSYS_TERMINAL: '1234' }).redsys).toBeUndefined();
    expect(
      config({ ...env, ...ON, REDSYS_SECRET_KEY: 'wrangler secret put REDSYS_SECRET_KEY' }).redsys,
    ).toBeUndefined();
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain('REDSYS_SECRET_KEY is not a Redsys key');
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain('99900888');
  });

  it('allows the local fake only on a local Worker on localhost, never on staging or production', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = { ...env, ...ON, REDSYS_SECRET_KEY: 'fake' };
    expect(config({ ...fake, REDSYS_LIVEMODE: 'true' }).redsys).toMatchObject({
      fake: true,
      livemode: false,
      secretKey: KEY,
    });
    expect(config({ ...fake, ENVIRONMENT: 'staging' }).redsys).toBeUndefined();
    expect(config({ ...fake, PUBLIC_ORIGIN: 'https://comandes.barrakudesbegur.org' }).redsys).toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'REDSYS_SECRET_KEY=fake works only on a local Worker on localhost: Redsys is off.',
    );
  });

  it('signs V2 with a live terminal’s own SHA-512 key, and V1 and the query with the 3DES one', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sha512 = 'Zx9-LiveSha512K/';
    const live = config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: sha512 }).redsys;
    expect(live).toMatchObject({ secretKey: KEY, sha512Key: sha512 });
    expect(config({ ...env, ...ON }).redsys).toMatchObject({ sha512Key: KEY });
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: 'disabled' }).redsys).toMatchObject({ sha512Key: KEY });
    // 16 printable characters or more (V2 takes the first 16, as Redsys does), no spaces. Anything else is off, and the
    // value is never logged. A test terminal's 32-character published key works in both secrets.
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: KEY }).redsys).toMatchObject({ sha512Key: KEY });
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: `${sha512}x` }).redsys).toMatchObject({
      sha512Key: `${sha512}x`,
    });
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: 'short' }).redsys).toBeUndefined();
    expect(config({ ...env, ...ON, REDSYS_SECRET_KEY_SHA512: 'with a space in!' }).redsys).toBeUndefined();
    expect(JSON.stringify(error.mock.calls)).toContain('REDSYS_SECRET_KEY_SHA512 is not a Redsys key');
    expect(JSON.stringify(error.mock.calls)).not.toContain('short');
    if (live === undefined) throw new Error('Redsys is off');
    const input = {
      order: '0412ABCDEFGH',
      amountCents: cents(1250),
      description: 'Quina',
      merchantData: 'pay_01test',
      urlOk: 'https://comandes.example.org/ok',
      urlKo: 'https://comandes.example.org/ko',
      merchantUrl: 'https://comandes.example.org/n',
    };
    const v2 = await signedForm(live, live.hosts.form, input);
    const { Ds_MerchantParameters: parameters, Ds_Signature: signature } = v2.fields;
    expect(await verify('HMAC_SHA512_V2', sha512, '0412ABCDEFGH', parameters, signature)).toBe(true);
    expect(await verify('HMAC_SHA512_V2', KEY, '0412ABCDEFGH', parameters, signature)).toBe(false);
    // V2 takes a key's first 16 characters (Redsys's «Firmar una operación»): a test terminal's 32-character key
    // signs as its first 16, and the live terminal's 16-character one as it is.
    expect(await orderKeyV2(KEY, '0412ABCDEFGH')).toBe(await orderKeyV2(KEY.slice(0, 16), '0412ABCDEFGH'));
    const v1 = await signedForm({ ...live, signatureVersion: 'HMAC_SHA256_V1' }, live.hosts.form, input);
    expect(
      await verify('HMAC_SHA256_V1', KEY, '0412ABCDEFGH', v1.fields.Ds_MerchantParameters, v1.fields.Ds_Signature),
    ).toBe(true);
    // A V2 notification signed with the SHA-512 key is Redsys's; one signed with the 3DES key isn't.
    const notification = encodeParameters('HMAC_SHA512_V2', {
      Ds_Order: '0412ABCDEFGH',
      Ds_MerchantCode: '999008881',
      Ds_Terminal: '1',
      Ds_TransactionType: '0',
      Ds_Response: '0000',
      Ds_Amount: '1250',
    });
    const signedWith = async (key: string) => ({
      Ds_SignatureVersion: 'HMAC_SHA512_V2',
      Ds_MerchantParameters: notification,
      Ds_Signature: await sign('HMAC_SHA512_V2', key, '0412ABCDEFGH', notification),
    });
    expect(await verifiedResult(live, await signedWith(sha512))).toMatchObject({ ds_order: '0412ABCDEFGH' });
    expect(await verifiedResult(live, await signedWith(KEY))).toBeUndefined();
  });

  it('is on in the tests, with Redsys’s public test terminal', () => {
    expect(config(env).redsys).toMatchObject({ merchantCode: '999008881', terminal: '1', livemode: false });
  });
});

describe('the signatures, against Redsys’s published examples', () => {
  it('HMAC_SHA512_V2: «firmar una operación» and the redirection manual v4.2, p.11–13', async () => {
    const parameters =
      'eyJEU19NRVJDSEFOVF9BTU9VTlQiOiI5OTkiLCJEU19NRVJDSEFOVF9PUkRFUiI6IjEyMzQ1Njc4OTAiLCJEU19NRVJDSEFOVF9NRVJDSEFO' +
      'VENPREUiOiI5OTkwMDg4ODEiLCJEU19NRVJDSEFOVF9DVVJSRU5DWSI6Ijk3OCIsIkRTX01FUkNIQU5UX1RSQU5TQUNUSU9OVFlQRSI6IjAi' +
      'LCJEU19NRVJDSEFOVF9URVJNSU5BTCI6IjEiLCJEU19NRVJDSEFOVF9NRVJDSEFOVFVSTCI6Imh0dHA6XC9cL3d3dy5wcnVlYmEuY29tXC91' +
      'cmxOb3RpZmljYWNpb24ucGhwIiwiRFNfTUVSQ0hBTlRfVVJMT0siOiJodHRwOlwvXC93d3cucHJ1ZWJhLmNvbVwvdXJsT0sucGhwIiwiRFNf' +
      'TUVSQ0hBTlRfVVJMS08iOiJodHRwOlwvXC93d3cucHJ1ZWJhLmNvbVwvdXJsS08ucGhwIn0';
    expect(await orderKeyV2(KEY, '1234567890')).toBe('RWt3/IPTzYRMXsQtkiGRKg==');
    expect(await sign('HMAC_SHA512_V2', KEY, '1234567890', parameters)).toBe(
      'Vjo02eSWq249IeZZp3R-ArFnGLhKY0OuzDDlx1BuVtZDC2yhczA7_11uZhsYzLZBCMFAz8u8uzGDX3AErHKmmw',
    );
  });

  it('HMAC_SHA512_V2: the «autorización» page’s example (order 00014338z744, 2,49 €)', async () => {
    const parameters =
      'eyJEU19NRVJDSEFOVF9PUkRFUiI6IjAwMDE0MzM4ejc0NCIsIkRTX01FUkNIQU5UX01FUkNIQU5UQ09ERSI6Ijk5OTAwODg4MSIsIkRTX01F' +
      'UkNIQU5UX1RFUk1JTkFMIjoiMDAxIiwiRFNfTUVSQ0hBTlRfQ1VSUkVOQ1kiOiI5NzgiLCJEU19NRVJDSEFOVF9UUkFOU0FDVElPTlRZUEUi' +
      'OiIwIiwiRFNfTUVSQ0hBTlRfQU1PVU5UIjoiMjQ5IiwiRFNfTUVSQ0hBTlRfTUVSQ0hBTlRVUkwiOiJodHRwOi8vd3d3LnBydWViYS5jb20v' +
      'dXJsTm90aWZpY2FjaW9uLnBocCIsIkRTX01FUkNIQU5UX1VSTE9LIjoiaHR0cDovL3d3dy5wcnVlYmEuY29tL3VybE9LLnBocCIsIkRTX01F' +
      'UkNIQU5UX1VSTEtPIjoiaHR0cDovL3d3dy5wcnVlYmEuY29tL3VybEtPLnBocCJ9';
    expect(await sign('HMAC_SHA512_V2', KEY, '00014338z744', parameters)).toBe(
      'DfXW23aJNwzzLH2IoV5c9YiRKOf4cUgTbd4XtDIxDM_P-XEr79S3cQy_GZUl6P2Sf-udXwRGI0_NoLJ3ChIJkg',
    );
  });

  it('HMAC_SHA256_V1, 3DES through workerd’s node:crypto: the REST manual v4.0.1, annex 2', async () => {
    const parameters =
      'eyJEU19NRVJDSEFOVF9NRVJDSEFOVENPREUiOiI5OTkwMDg4ODEiLCJEU19NRVJDSEFOVF9URVJNSU5BTCI6IjEiLCJEU19NRVJDSEFOVF9P' +
      'UkRFUiI6IjA2MDgwMjMyNTgwIiwiRFNfTUVSQ0hBTlRfQU1PVU5UIjoiMTAwIiwiRFNfTUVSQ0hBTlRfQ1VSUkVOQ1kiOiI5NzgiLCJEU19N' +
      'RVJDSEFOVF9UUkFOU0FDVElPTlRZUEUiOiIzIn0=';
    expect(bytesHex(orderKeyV1(KEY, '06080232580'))).toBe('a5334014a4f010c8779cef789886c123');
    expect(await sign('HMAC_SHA256_V1', KEY, '06080232580', parameters)).toBe(
      'GmHwTovthyrztLs7D77GflclBzsANderHe3zFF6JiZQ=',
    );
  });

  it('the query service: the Consulta SOAP manual’s example (§3.3.1, order 5799L)', async () => {
    const version =
      '<Version Ds_Version="0.0"><Message><Transaction><Ds_MerchantCode>999008881</Ds_MerchantCode>' +
      '<Ds_Terminal>1</Ds_Terminal><Ds_Order>5799L</Ds_Order><Ds_TransactionType>3</Ds_TransactionType>' +
      '</Transaction></Message></Version>';
    expect(await signSoap(KEY, '5799L', version)).toBe('1KoxTgTakbTprzJ2N/e9JJ8yw/C3QzeNafbUMCNGSFM=');
  });

  it('verifies what it signs, in both versions and either Base64, and refuses one byte changed', async () => {
    const parameters = encodeParameters('HMAC_SHA512_V2', { Ds_Order: '1234ABCD', Ds_Amount: '600' });
    const v2 = await sign('HMAC_SHA512_V2', KEY, '1234ABCD', parameters);
    expect(await verify('HMAC_SHA512_V2', KEY, '1234ABCD', parameters, v2)).toBe(true);
    // HMAC_SHA512_V1 is V2 with `=` kept: the same MAC.
    expect(await verify('HMAC_SHA512_V1', KEY, '1234ABCD', parameters, `${v2}==`)).toBe(true);
    expect(await verify('HMAC_SHA512_V2', KEY, '1234ABCD', parameters, flipped(v2))).toBe(false);
    expect(await verify('HMAC_SHA512_V2', KEY, '1234ABCE', parameters, v2)).toBe(false);
    const v1 = await sign('HMAC_SHA256_V1', KEY, '1234ABCD', parameters);
    // Requests are standard Base64; notifications come URL-safe: either verifies.
    expect(
      await verify('HMAC_SHA256_V1', KEY, '1234ABCD', parameters, v1.replaceAll('+', '-').replaceAll('/', '_')),
    ).toBe(true);
  });

  it('reads parameters in either alphabet, keys in any case, values URL-decoded', () => {
    const json = JSON.stringify({
      DS_ORDER: '1234ABCD',
      Ds_Date: '27%2F12%2F2026',
      Ds_Amount: 600,
      Ds_Hour: '21%3A05',
    });
    const standard = btoa(json);
    const url = standard.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
    for (const encoded of [standard, url]) {
      expect(decodeParameters(encoded)).toEqual({
        ds_order: '1234ABCD',
        ds_date: '27/12/2026',
        ds_amount: '600',
        ds_hour: '21:05',
      });
    }
    expect(decodeParameters('not base64!')).toBeUndefined();
    expect(decodeParameters(btoa('[1,2]'))).toBeUndefined();
  });
});

describe('the form', () => {
  it('asks for a payment of the try’s amount in euros, in Catalan, with our URLs, and signs it (V2)', async () => {
    const form = await signedForm(REDSYS_TEST, REDSYS_TEST.hosts.form, {
      order: '0412ABCDEFGH',
      amountCents: cents(1250),
      description: 'Quina Musical · comanda 7 · Cervesa à la ñ',
      merchantData: 'pay_01test',
      urlOk: 'https://comandes.example.org/v1/redsys/return/RDS0/ok',
      urlKo: 'https://comandes.example.org/v1/redsys/return/RDS0/ko',
      merchantUrl: 'https://comandes.example.org/v1/redsys/notifications',
    });
    expect(form.action).toBe('https://sis-t.redsys.es:25443/sis/realizarPago');
    expect(form.fields.Ds_SignatureVersion).toBe('HMAC_SHA512_V2');
    expect(form.fields.Ds_MerchantParameters).not.toMatch(/[+/=]/u);
    expect(decodeParameters(form.fields.Ds_MerchantParameters)).toEqual({
      ds_merchant_amount: '1250',
      ds_merchant_order: '0412ABCDEFGH',
      ds_merchant_merchantcode: '999008881',
      ds_merchant_currency: '978',
      ds_merchant_transactiontype: '0',
      ds_merchant_terminal: '1',
      ds_merchant_merchanturl: 'https://comandes.example.org/v1/redsys/notifications',
      ds_merchant_urlok: 'https://comandes.example.org/v1/redsys/return/RDS0/ok',
      ds_merchant_urlko: 'https://comandes.example.org/v1/redsys/return/RDS0/ko',
      ds_merchant_consumerlanguage: '3',
      ds_merchant_productdescription: 'Quina Musical - comanda 7 - Cervesa a la n',
      ds_merchant_merchantdata: 'pay_01test',
      ds_merchant_excep_sca: 'LWV',
    });
    expect(
      await verify('HMAC_SHA512_V2', KEY, '0412ABCDEFGH', form.fields.Ds_MerchantParameters, form.fields.Ds_Signature),
    ).toBe(true);
  });

  it('asks to skip the bank’s check only for an unsaved card, up to 30 €, where the exemption is on', async () => {
    const input: FormInput = {
      order: '0412ABCDEFGH',
      amountCents: cents(300),
      description: 'Quina',
      merchantData: 'pay_01test',
      urlOk: 'https://comandes.example.org/ok',
      urlKo: 'https://comandes.example.org/ko',
      merchantUrl: 'https://comandes.example.org/n',
    };
    const exemption = async (extra: Partial<FormInput>, redsys = REDSYS_TEST): Promise<unknown> => {
      const form = await signedForm(redsys, redsys.hosts.form, { ...input, ...extra });
      return decodeParameters(form.fields.Ds_MerchantParameters)?.['ds_merchant_excep_sca'];
    };
    expect(await exemption({})).toBe('LWV');
    expect(await exemption({ amountCents: cents(3000) })).toBe('LWV');
    expect(await exemption({ amountCents: cents(3001) })).toBeUndefined();
    // Keeping a card always gets the bank's check; a kept card is on this page because its bank asked for it.
    expect(await exemption({ card: { kind: 'save' } })).toBeUndefined();
    expect(await exemption({ card: { kind: 'use', reference: 'abc' } })).toBeUndefined();
    expect(await exemption({ bizum: { phone: '+34600000001' } })).toBeUndefined();
    expect(await exemption({}, { ...REDSYS_TEST, lowValueExemption: false })).toBeUndefined();
  });

  it('keeps descriptions plain and at most 125 characters', () => {
    expect(plainDescription('Festa Major d’Aiguafreda · comanda 12')).toBe('Festa Major d Aiguafreda - comanda 12');
    expect(plainDescription('Quina Musical · comanda 7')).toMatch(/^[\x20-\x7E]+$/u);
    expect(plainDescription('😀')).toBe('Barrakudes');
    expect(plainDescription('x'.repeat(200))).toHaveLength(125);
  });

  it('makes order numbers Redsys takes and keys of ours nobody can guess', () => {
    for (let index = 0; index < 50; index += 1) {
      expect(newRedsysOrder()).toMatch(REDSYS_ORDER_PATTERN);
      expect(newRedsysOrder()).toHaveLength(12);
      expect(newRedsysRef()).toMatch(REF_PATTERN);
    }
  });

  it('hands out comandes’ page only on https', () => {
    expect(redsysPageUrl('https://comandes.example.org', 'RDSX')).toBe(
      'https://comandes.example.org/v1/redsys/pay/RDSX',
    );
    expect(() => redsysPageUrl('http://localhost:8787', 'RDSX')).toThrow(/https/u);
  });
});

describe('comandes’ page that posts the form', () => {
  it('posts it with one script allowed by its hash, and nothing else may load', async () => {
    const form = await signedForm(REDSYS_TEST, REDSYS_TEST.hosts.form, {
      order: '0412ABCDEFGH',
      amountCents: cents(1250),
      description: 'Quina',
      merchantData: 'pay_01test',
      urlOk: 'https://comandes.example.org/ok',
      urlKo: 'https://comandes.example.org/ko',
      merchantUrl: 'https://comandes.example.org/n',
    });
    const html = payPageHtml(form, cents(1250), 'https://comandes.example.org/v1/redsys/return/RDSX/back', {
      name: 'Barrakudes <prova>',
      taxId: 'G00000000',
      address: 'Begur, Espanya',
      phone: '+34 600 000 000',
    });
    expect(html).toContain('action="https://sis-t.redsys.es:25443/sis/realizarPago"');
    // Who sells, during payment, escaped.
    expect(html).toContain(
      '<p class="seller">Ven: Barrakudes &lt;prova&gt; · NIF G00000000 · Begur, Espanya · +34 600 000 000</p>',
    );
    expect(payPageHtml(form, cents(1250), 'https://comandes.example.org/b', undefined)).not.toContain('Ven:');
    expect(html).toContain(`name="Ds_MerchantParameters" value="${form.fields.Ds_MerchantParameters}"`);
    expect(html).toContain('Obrint la pàgina del banc…');
    expect(html).toContain('12,50');
    expect(html).toContain('lang="ca"');
    const script = /<script>([\s\S]*)<\/script>/u.exec(html)?.[1] ?? '';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    const csp = await payPageCsp();
    expect(csp).toContain(`script-src 'sha256-${hash}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('form-action');
  });
});

describe('Redsys’s answers', () => {
  it('reads the query’s operations, and an order it never saw as none', async () => {
    const order = '0412ABCDEFGH';
    const version =
      '<Version Ds_Version="0.0"><Message><Response><Ds_MerchantCode>999008881</Ds_MerchantCode>' +
      `<Ds_Terminal>1</Ds_Terminal><Ds_Order>${order}</Ds_Order><Ds_TransactionType>0</Ds_TransactionType>` +
      '<Ds_Amount>600</Ds_Amount><Ds_Currency>978</Ds_Currency><Ds_State>F</Ds_State><Ds_Response>0190</Ds_Response>' +
      '</Response><Response><Ds_Order>0412ABCDEFGH</Ds_Order><Ds_TransactionType>0</Ds_TransactionType>' +
      '<Ds_Amount>600</Ds_Amount><Ds_State>F</Ds_State><Ds_Response>0000</Ds_Response>' +
      '<Ds_AuthorisationCode>492541</Ds_AuthorisationCode></Response><Response><Ds_TransactionType>3</Ds_TransactionType>' +
      '<Ds_Amount>200</Ds_Amount><Ds_State>F</Ds_State><Ds_Response>0900</Ds_Response></Response></Message></Version>';
    const answer = `<Messages>${version}<Signature>${await signSoap(KEY, order, version)}</Signature></Messages>`;
    const operations = await readMonitorAnswer(REDSYS_TEST, order, answer);
    expect(operations).toHaveLength(3);
    // A refused card, then another paid on the same page: paid wins.
    expect(statusOf(operations)).toEqual({
      state: 'succeeded',
      amountCents: 600,
      authCode: '492541',
      refundedCents: [200],
    });
    expect(outcomeOf(statusOf(operations), cents(600))).toEqual({
      response: 'OK',
      amountCents: 600,
      currency: 'EUR',
      authCode: '492541',
    });
    // Paid, though Redsys doesn't repeat how much: it's what the try asked for.
    expect(outcomeOf({ state: 'succeeded', refundedCents: [] }, cents(600))).toMatchObject({ amountCents: 600 });
    expect(statusOf(operations.slice(0, 1))).toEqual({
      state: 'failed',
      failureReason: 'Redsys: 0190',
      refundedCents: [],
    });
    expect(
      await readMonitorAnswer(
        REDSYS_TEST,
        order,
        '<Messages><ErrorMsg><Ds_ErrorCode>XML0024</Ds_ErrorCode></ErrorMsg></Messages>',
      ),
    ).toEqual([]);
    await expect(readMonitorAnswer(REDSYS_TEST, order, answer.replace('0900', '0901'))).rejects.toThrow(/signature/u);
    const started = await readMonitorAnswer(
      REDSYS_TEST,
      order,
      `<Messages><Version Ds_Version="0.0"><Message><Response><Ds_TransactionType>0</Ds_TransactionType><Ds_State>S</Ds_State></Response></Message></Version></Messages>`,
    );
    expect(statusOf(started)).toEqual({ state: 'pending', refundedCents: [] });
  });

  it('reads a real answer from Redsys’s test environment: the payment and each refund, its signature checked', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(MONITOR_ANSWER));
    const status = await redsysWith(REDSYS_TEST, 'https://comandes.example.org').status(MONITOR_ORDER);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(status).toEqual({ state: 'succeeded', amountCents: 1000, refundedCents: [100, 200, 200] });
    // A changed amount breaks Redsys's signature: the answer isn't believed.
    fetchMock.mockResolvedValueOnce(new Response(MONITOR_ANSWER.replace('&gt;100&lt;', '&gt;900&lt;')));
    await expect(redsysWith(REDSYS_TEST, 'https://comandes.example.org').status(MONITOR_ORDER)).rejects.toMatchObject({
      unclear: true,
    });
  });

  it('reads <Response> blocks with attributes, and a signature in either Base64 form', async () => {
    const order = '0412ABCDEFGH';
    const version =
      '<Version Ds_Version="0.0"><Message><Response Ds_Version="0.0"><Ds_Order>0412ABCDEFGH</Ds_Order>' +
      '<Ds_TransactionType>3</Ds_TransactionType><Ds_Amount>250</Ds_Amount><Ds_State>F</Ds_State>' +
      '<Ds_Response>0900</Ds_Response></Response></Message></Version>';
    const signature = await signSoap(KEY, order, version);
    const urlSafe = signature.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
    const operations = await readMonitorAnswer(
      REDSYS_TEST,
      order,
      `<Messages>${version}<Signature>${urlSafe}</Signature></Messages>`,
    );
    expect(statusOf(operations)).toEqual({ state: 'pending', refundedCents: [250] });
    const broken = version.replace('<Ds_TransactionType>3', '<Ds_TransactionType>refund');
    await expect(
      readMonitorAnswer(
        REDSYS_TEST,
        order,
        `<Messages>${broken}<Signature>${await signSoap(KEY, order, broken)}</Signature></Messages>`,
      ),
    ).rejects.toMatchObject({ unclear: true });
  });

  it('signs the query in V1 over its <Version> element', async () => {
    const message = await monitorMessage(REDSYS_TEST, '0000PROBE000');
    expect(message).toContain('<Monitor><Ds_MerchantCode>999008881</Ds_MerchantCode><Ds_Terminal>1</Ds_Terminal>');
    expect(message).toContain('<SignatureVersion>HMAC_SHA256_V1</SignatureVersion>');
    const version = /<Version[\s\S]*<\/Version>/u.exec(message)?.[0] ?? '';
    expect(message).toContain(`<Signature>${await signSoap(KEY, '0000PROBE000', version)}</Signature>`);
    await expect(monitorMessage(REDSYS_TEST, '<x>')).rejects.toThrow(RangeError);
  });

  it('reads the probe: no operations is a working key, a bad signature isn’t, silence tells nothing', async () => {
    expect(await probeWith(() => Promise.resolve([]))).toBe('ok');
    expect(await probeWith(() => Promise.reject(new RedsysApiError(200, 'XML0023', 'refused', false)))).toBe(
      'rejected',
    );
    expect(await probeWith(() => Promise.reject(new RedsysApiError(200, 'XML0041', 'off', false)))).toBe('unknown');
    expect(await probeWith(() => Promise.reject(new RedsysApiError(0, undefined, 'timeout', true)))).toBe('unknown');
  });

  it('checks the SHA-512 key with a V2 refund that can’t refund anything: `SIS0042` is a refusal', async () => {
    // Ours are digits and capitals (`newRedsysOrder`): the probe's has small letters, so it's never one of ours.
    expect(/^\d{4}[0-9A-Z]{0,8}$/u.test(PROBE_V2_ORDER)).toBe(false);
    expect(PROBE_V2_ORDER).toMatch(REDSYS_ORDER_PATTERN);
    expect(await probeV2With(() => Promise.reject(new RedsysApiError(200, 'SIS0042', 'refused', false)))).toBe(
      'rejected',
    );
    expect(await probeV2With(() => Promise.reject(new RedsysApiError(200, 'SIS0054', 'refused', false)))).toBe(
      'unknown',
    );
    expect(await probeV2With(() => Promise.reject(new RedsysApiError(0, undefined, 'timeout', true)))).toBe('unknown');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const v2 = { signatureVersion: 'HMAC_SHA512_V2' } as const;
    const v1 = { signatureVersion: 'HMAC_SHA256_V1' } as const;
    const ok = () => Promise.resolve('ok' as const);
    const rejected = () => Promise.resolve('rejected' as const);
    const unknown = () => Promise.resolve('unknown' as const);
    expect(await probeBoth(v2, ok, unknown)).toBe('ok');
    expect(await probeBoth(v2, ok, rejected)).toBe('rejected');
    expect(await probeBoth(v2, rejected, unknown)).toBe('rejected');
    expect(await probeBoth(v1, ok, rejected)).toBe('ok');
    expect(warn).toHaveBeenCalled();

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        urlOf(url).includes('SerClsWSConsulta')
          ? new Response(
              '<soapenv:Envelope><soapenv:Body><consultaOperacionesReturn>&lt;Messages&gt;&lt;Version&gt;&lt;Message&gt;' +
                '&lt;ErrorMsg&gt;&lt;Ds_ErrorCode&gt;XML0024&lt;/Ds_ErrorCode&gt;&lt;/ErrorMsg&gt;&lt;/Message&gt;' +
                '&lt;/Version&gt;&lt;/Messages&gt;</consultaOperacionesReturn></soapenv:Body></soapenv:Envelope>',
            )
          : Response.json({ errorCode: 'SIS0054' }),
      ),
    );
    expect(await redsysWith(REDSYS_TEST, 'https://comandes.example.org').probe()).toBe('ok');
    const refundCall = fetchMock.mock.calls.find(([url]) => urlOf(url).endsWith('/sis/rest/trataPeticionREST'));
    const body = z
      .object({ Ds_SignatureVersion: z.string(), Ds_MerchantParameters: z.string() })
      .parse(JSON.parse(typeof refundCall?.[1]?.body === 'string' ? refundCall[1].body : ''));
    expect(body.Ds_SignatureVersion).toBe('HMAC_SHA512_V2');
    expect(decodeParameters(body.Ds_MerchantParameters)).toMatchObject({
      ds_merchant_order: PROBE_V2_ORDER,
      ds_merchant_transactiontype: '3',
      ds_merchant_amount: '1',
    });
  });

  it('sends a Bizum request to pay over RTP’s REST endpoint, and reads its answer', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const answer = async (fields: Record<string, string>) => {
      const parameters = encodeParameters('HMAC_SHA512_V2', { Ds_Order: '0412ABCDEFGH', ...fields });
      return Response.json({
        Ds_SignatureVersion: 'HMAC_SHA512_V2',
        Ds_MerchantParameters: parameters,
        Ds_Signature: await sign('HMAC_SHA512_V2', KEY, '0412ABCDEFGH', parameters),
      });
    };
    const redsys = redsysWith(REDSYS_TEST, 'https://comandes.example.org');
    const input = {
      order: '0412ABCDEFGH',
      amountCents: cents(150),
      phone: '+34700000000',
      merchantUrl: 'https://comandes.example.org/v1/redsys/notifications',
      merchantData: 'pay_01test',
      description: 'Quina Musical · comanda 7',
    };
    fetchMock.mockResolvedValueOnce(await answer({ Ds_Response: '9998', Ds_RtpResponse: 'BIZ00000' }));
    expect(await redsys.bizumRequest(input)).toEqual({ kind: 'sent' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://sis-t.redsys.es:25443/sis/rest/RTP/trataPeticionREST');
    const sent = z
      .object({ Ds_MerchantParameters: z.string() })
      .parse(JSON.parse(typeof init?.body === 'string' ? init.body : ''));
    expect(decodeParameters(sent.Ds_MerchantParameters)).toEqual({
      ds_merchant_order: '0412ABCDEFGH',
      ds_merchant_merchantcode: '999008881',
      ds_merchant_terminal: '1',
      ds_merchant_currency: '978',
      ds_merchant_amount: '150',
      ds_merchant_transactiontype: '0',
      ds_merchant_paymethods: 'z',
      ds_merchant_merchanturl: 'https://comandes.example.org/v1/redsys/notifications',
      ds_merchant_bizum_mobilenumber: '+34700000000',
      ds_merchant_merchantdata: 'pay_01test',
      ds_merchant_productdescription: 'Quina Musical - comanda 7',
    });
    fetchMock.mockResolvedValueOnce(
      await answer({ Ds_Response: '9998', Ds_RtpResponse: 'BIZ00233', Ds_Bizum_IdOper: '2159276' }),
    );
    expect(await redsys.bizumRequest(input)).toEqual({ kind: 'backup', idOper: '2159276' });
    fetchMock.mockResolvedValueOnce(Response.json({ errorCode: 'SIS0458' }));
    expect(await redsys.bizumRequest(input)).toEqual({ kind: 'refused', code: 'SIS0458', terminal: true });
    fetchMock.mockRejectedValueOnce(new Error('The operation was aborted due to timeout'));
    await expect(redsys.bizumRequest(input)).rejects.toMatchObject({ unclear: true });
  });

  it('refunds over REST: `0900` is done, an `errorCode` is a refusal, and the answer’s signature is checked', async () => {
    const answer = async (response: string) => {
      const parameters = encodeParameters('HMAC_SHA512_V2', {
        Ds_Amount: '200',
        Ds_Currency: '978',
        Ds_Order: '0412ABCDEFGH',
        Ds_MerchantCode: '999008881',
        Ds_Terminal: '1',
        Ds_Response: response,
        Ds_TransactionType: '3',
      });
      return Response.json({
        Ds_SignatureVersion: 'HMAC_SHA512_V2',
        Ds_MerchantParameters: parameters,
        Ds_Signature: await sign('HMAC_SHA512_V2', KEY, '0412ABCDEFGH', parameters),
      });
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const redsys = redsysWith(REDSYS_TEST, 'https://comandes.example.org');
    fetchMock.mockResolvedValueOnce(await answer('0900'));
    await redsys.refund({ order: '0412ABCDEFGH', amountCents: cents(200) });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://sis-t.redsys.es:25443/sis/rest/trataPeticionREST');
    const sent = z
      .object({ Ds_MerchantParameters: z.string() })
      .parse(JSON.parse(typeof init?.body === 'string' ? init.body : ''));
    expect(decodeParameters(sent.Ds_MerchantParameters)).toEqual({
      ds_merchant_order: '0412ABCDEFGH',
      ds_merchant_merchantcode: '999008881',
      ds_merchant_terminal: '1',
      ds_merchant_transactiontype: '3',
      ds_merchant_currency: '978',
      ds_merchant_amount: '200',
    });
    fetchMock.mockResolvedValueOnce(Response.json({ errorCode: 'SIS0057' }));
    await expect(redsys.refund({ order: '0412ABCDEFGH', amountCents: cents(200) })).rejects.toMatchObject({
      code: 'SIS0057',
      unclear: false,
    });
    fetchMock.mockResolvedValueOnce(await answer('0950'));
    await expect(redsys.refund({ order: '0412ABCDEFGH', amountCents: cents(200) })).rejects.toMatchObject({
      code: '0950',
    });
    const forged = await answer('0900');
    const body = z.record(z.string(), z.string()).parse(await forged.json());
    fetchMock.mockResolvedValueOnce(Response.json({ ...body, Ds_Signature: flipped(body['Ds_Signature'] ?? '') }));
    await expect(restCall(REDSYS_TEST, { DS_MERCHANT_ORDER: '0412ABCDEFGH' })).rejects.toMatchObject({ unclear: true });
    fetchMock.mockRejectedValueOnce(new Error('The operation was aborted due to timeout'));
    await expect(redsys.refund({ order: '0412ABCDEFGH', amountCents: cents(200) })).rejects.toMatchObject({
      unclear: true,
    });
    // The connection dies while the answer is read: Redsys has done it already.
    const cut = new ReadableStream({
      start(controller) {
        controller.error(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(cut, { headers: { 'content-type': 'application/json' } }));
    await expect(restCall(REDSYS_TEST, { DS_MERCHANT_ORDER: '0412ABCDEFGH' })).rejects.toMatchObject({
      name: 'RedsysApiError',
      unclear: true,
    });
  });
});

describe('the raw routes', () => {
  it('refuses a notification with a bad signature, or for another merchant, changing nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = await postResult(await signedResult({ order: '0412ABCDEFGH', amount: 600 }, { badSignature: true }));
    expect(bad.status).toBe(400);
    const other = await postResult(
      await signedResult({ order: '0412ABCDEFGH', amount: 600, merchantCode: '327234688' }),
    );
    expect(other.status).toBe(400);
    const missing = await call('/redsys/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'Ds_Signature=x',
    });
    expect(missing.status).toBe(400);
    expect(warn).toHaveBeenCalled();
  });

  it('acknowledges a signed notification for an order number that isn’t ours, and one of another type', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await postResult(await signedResult({ order: '0412NOTOURS0', amount: 600 }))).status).toBe(200);
    expect(warn).toHaveBeenCalledWith('A Redsys notification for an order number that isn’t ours', expect.anything());
    expect((await postResult(await signedResult({ order: '0412NOTOURS0', amount: 600, type: '1' }))).status).toBe(200);
  });

  it('sends an unknown try’s page and return to the home page, and the fake is a 404 here', async () => {
    const page = await call('/redsys/pay/RDS00000000000000000', { redirect: 'manual' });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('http://localhost:8787');
    const back = await call('/redsys/return/RDS00000000000000000/ok', { redirect: 'manual' });
    expect(back.status).toBe(302);
    const fake = await call('/redsys/fake/realizarPago', { method: 'POST', body: new URLSearchParams({}) });
    expect(fake.status).toBe(404);
  });
});

async function callApp(path: string, init: RequestInit, environment: Env) {
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`${ORIGIN}/v1${path}`, init), environment, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, headers: response.headers, body: await response.text() };
}

describe('the local fake', () => {
  it('checks the form’s signature, shows the amount, and «Pagar amb targeta» pays through a signed notification', async () => {
    fakeStripe();
    const { night } = await redsysNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 600,
    });
    expectStatus(placed, 201);
    const ref = refOf(text(placed.body, 'redirect', 'url'));
    const page = await call(`/redsys/pay/${ref}`, { redirect: 'manual' });
    const html = await page.response.text();
    expect(html).toContain('<p class="seller">Ven: Barrakudes (prova) · NIF G00000000 · Begur</p>');
    const fields = new URLSearchParams();
    for (const [, name, value] of html.matchAll(/name="(Ds_\w+)" value="([^"]*)"/gu)) {
      fields.set(name ?? '', value ?? '');
    }
    expect([...fields.keys()]).toEqual(['Ds_SignatureVersion', 'Ds_MerchantParameters', 'Ds_Signature']);

    // A local Worker with the fake (it signs with Redsys's public test key, the tests' own).
    const fakeEnv = { ...env, REDSYS_SECRET_KEY: 'fake' };
    const shown = await callApp('/redsys/fake/realizarPago', { method: 'POST', body: fields }, fakeEnv);
    expect(shown.status).toBe(200);
    expect(shown.body).toMatch(/>6,00\s€</u);
    expect(shown.body).toContain('>Pagar amb targeta<');
    expect(shown.body).toContain('>Cancel·lar<');
    const forged = new URLSearchParams(fields);
    forged.set('Ds_Signature', flipped(fields.get('Ds_Signature') ?? ''));
    expect((await callApp('/redsys/fake/realizarPago', { method: 'POST', body: forged }, fakeEnv)).status).toBe(400);

    const chosen = new URLSearchParams(fields);
    chosen.set('result', 'bizum');
    const paid = await callApp('/redsys/fake/realizarPago/result', { method: 'POST', body: chosen }, fakeEnv);
    expect(paid.status).toBe(303);
    const back = new URL(paid.headers.get('location') ?? '');
    expect(`${back.origin}${back.pathname}`).toBe(`${ORIGIN}/v1/redsys/return/${ref}/ok`);
    expect(back.searchParams.get('Ds_SignatureVersion')).toBe('HMAC_SHA512_V2');
    const order = await call(`/events/${night.eventId}/orders/${text(placed.body, 'order', 'id')}`, {
      headers: customerHeaders(text(placed.body, 'customer', 'token')),
    });
    expect(order.body).toMatchObject({
      status: 'placed',
      payments: [{ status: 'succeeded', provider: 'redsys' }],
    });
  });
});
