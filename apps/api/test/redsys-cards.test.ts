import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { cents } from '@comandes/domain';

import { colorDepth, dropCard, finishCheck, payWithCard, payWithForm } from '../src/integrations/redsys/cards.ts';
import { RedsysApiError } from '../src/integrations/redsys/client.ts';
import { cardFields, signedForm } from '../src/integrations/redsys/form.ts';
import { keptCardOf, RedsysResult } from '../src/integrations/redsys/notification.ts';
import { decodeParameters, encodeParameters, sign } from '../src/integrations/redsys/signature.ts';
import { REDSYS_TEST } from './redsys-fixtures.ts';

/**
 * Kept cards against Redsys's REST service (src/integrations/redsys/cards.ts), with `fetch` answering as sis-t did on
 * 18 Dec 2026 for Redsys's public test terminal: the two steps' parameters, and how each answer reads.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const ORDER = '0412ABCDEFGH';
const REFERENCE = 'b262b3ad394f57e327d507d01b336b77d5135611';

async function answer(fields: Record<string, unknown>): Promise<Response> {
  const parameters = encodeParameters('HMAC_SHA512_V2', {
    Ds_Order: ORDER,
    Ds_MerchantCode: '999008881',
    Ds_Terminal: '1',
    Ds_TransactionType: '0',
    ...z.record(z.string(), z.union([z.string(), z.record(z.string(), z.string())])).parse(fields),
  });
  return Response.json({
    Ds_SignatureVersion: 'HMAC_SHA512_V2',
    Ds_MerchantParameters: parameters,
    Ds_Signature: await sign('HMAC_SHA512_V2', REDSYS_TEST.sha512Key, ORDER, parameters),
  });
}

/** What iniciaPeticion answered on sis-t for a reference (protocol, transaction id, exemptions allowed). */
function started(exemptions = 'LWV;TRA[30.0];COR;MIT;ATD'): Promise<Response> {
  return answer({
    Ds_EMV3DS: {
      protocolVersion: '2.2.0',
      threeDSServerTransID: '0a85d5a4-06c4-4ebb-98f2-b112bd508f0d',
      threeDSInfo: 'CardConfiguration',
    },
    ...(exemptions === '' ? {} : { Ds_Excep_SCA: exemptions }),
    Ds_Card_PSD2: 'Y',
  });
}

const INPUT = {
  order: ORDER,
  amountCents: cents(300),
  reference: REFERENCE,
  cofTxnid: '2512180000001',
  description: 'Quina Musical · comanda 7',
  merchantData: 'pay_01test',
  merchantUrl: 'https://comandes.example.org/v1/redsys/notifications',
  notificationUrl: 'https://comandes.example.org/v1/redsys/return/RDS00000000000000000/ko',
  browser: {
    acceptHeader: 'application/json',
    userAgent: 'Mozilla/5.0 (iPhone)',
    language: 'ca-ES',
    colorDepth: 30,
    screenWidth: 390,
    screenHeight: 844,
    timeZoneOffset: -60,
    javaEnabled: false,
  },
};

/** The parameters of the n-th call, decoded, and its URL. */
function sent(fetchMock: { mock: { calls: unknown[][] } }, index: number) {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  const body = z.object({ body: z.string() }).parse(init);
  const merchant = z.object({ Ds_MerchantParameters: z.string() }).parse(JSON.parse(body.body));
  const raw = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(Buffer.from(merchant.Ds_MerchantParameters, 'base64url').toString('utf8')));
  return { url, raw, fields: decodeParameters(merchant.Ds_MerchantParameters) };
}

describe('paying with a kept card over REST', () => {
  it('asks for the card’s 3-D Secure data, then pays with the browser’s, the reference and LWV up to 30 €', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(
        await answer({ Ds_Amount: '300', Ds_Currency: '978', Ds_Response: '0000', Ds_AuthorisationCode: '149646' }),
      );
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'paid', amountCents: 300, authCode: '149646' });
    const first = sent(fetchMock, 0);
    expect(first.url).toBe('https://sis-t.redsys.es:25443/sis/rest/iniciaPeticionREST');
    expect(first.raw).toEqual({
      DS_MERCHANT_ORDER: ORDER,
      DS_MERCHANT_MERCHANTCODE: '999008881',
      DS_MERCHANT_TERMINAL: '1',
      DS_MERCHANT_TRANSACTIONTYPE: '0',
      DS_MERCHANT_CURRENCY: '978',
      DS_MERCHANT_AMOUNT: '300',
      DS_MERCHANT_IDENTIFIER: REFERENCE,
      DS_MERCHANT_EXCEP_SCA: 'Y',
      DS_MERCHANT_EMV3DS: { threeDSInfo: 'CardData' },
    });
    const second = sent(fetchMock, 1);
    expect(second.url).toBe('https://sis-t.redsys.es:25443/sis/rest/trataPeticionREST');
    expect(second.raw).toMatchObject({
      DS_MERCHANT_ORDER: ORDER,
      DS_MERCHANT_AMOUNT: '300',
      DS_MERCHANT_IDENTIFIER: REFERENCE,
      DS_MERCHANT_COF_INI: 'N',
      DS_MERCHANT_COF_TYPE: 'C',
      DS_MERCHANT_COF_TXNID: '2512180000001',
      DS_MERCHANT_EXCEP_SCA: 'LWV',
      DS_MERCHANT_MERCHANTDATA: 'pay_01test',
      DS_MERCHANT_EMV3DS: {
        threeDSInfo: 'AuthenticationData',
        protocolVersion: '2.2.0',
        browserAcceptHeader: 'application/json',
        browserUserAgent: 'Mozilla/5.0 (iPhone)',
        browserJavaEnabled: 'false',
        browserJavascriptEnabled: 'true',
        browserLanguage: 'ca-ES',
        browserColorDepth: '24',
        browserScreenHeight: '844',
        browserScreenWidth: '390',
        browserTZ: '-60',
        threeDSServerTransID: '0a85d5a4-06c4-4ebb-98f2-b112bd508f0d',
        notificationURL: INPUT.notificationUrl,
        threeDSCompInd: 'N',
      },
    });
    // No card number, ever, and no payment without authentication.
    expect(second.raw).not.toHaveProperty('DS_MERCHANT_PAN');
    expect(second.raw).not.toHaveProperty('DS_MERCHANT_DIRECTPAYMENT');
  });

  it('asks for no exemption above 30 €, or where the terminal has none', async () => {
    const paid = async () => answer({ Ds_Amount: '3100', Ds_Response: '0000' });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await paid())
      .mockResolvedValueOnce(await started(''))
      .mockResolvedValueOnce(await paid());
    await payWithCard(REDSYS_TEST, { ...INPUT, amountCents: cents(3100) });
    expect(sent(fetchMock, 1).raw).not.toHaveProperty('DS_MERCHANT_EXCEP_SCA');
    await payWithCard(REDSYS_TEST, INPUT);
    expect(sent(fetchMock, 3).raw).not.toHaveProperty('DS_MERCHANT_EXCEP_SCA');
  });

  it('reads a challenge, and a refusal for want of authentication, as the bank’s check', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(
        await answer({
          Ds_Amount: '300',
          Ds_EMV3DS: {
            threeDSInfo: 'ChallengeRequest',
            protocolVersion: '2.2.0',
            acsURL: 'https://sis-d.redsys.es/sis-simulador-web/authenticationRequest.jsp',
            creq: 'eyJ0aHJlZURT',
          },
        }),
      )
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await answer({ Ds_Amount: '300', Ds_Response: '0195' }));
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'confirm', why: 'challenge' });
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'confirm', why: '0195' });
  });

  it('sends a card without 3-D Secure 2 data to Redsys’s page', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(await answer({ Ds_Card_PSD2: 'N' }));
    expect(await payWithCard(REDSYS_TEST, INPUT)).toMatchObject({ kind: 'confirm' });
  });

  it('refuses, and says when to forget the card', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await answer({ Ds_Amount: '300', Ds_Response: '0190' }))
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await answer({ Ds_Amount: '300', Ds_Response: '101' }))
      .mockResolvedValueOnce(Response.json({ errorCode: 'SIS0321' }))
      .mockResolvedValueOnce(Response.json({ errorCode: 'SIS0298' }));
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'refused', code: '0190', forget: false });
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'refused', code: '0101', forget: true });
    // The first step refused: the reference isn't ours (forgotten), or the terminal takes none (kept).
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'refused', code: 'SIS0321', forget: true });
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'refused', code: 'SIS0298', forget: false });
  });

  it('throws an unclear error when the payment’s answer is lost, and never when the first step’s is', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(await started())
      .mockRejectedValueOnce(new Error('timeout'));
    expect(await payWithCard(REDSYS_TEST, INPUT)).toMatchObject({ kind: 'confirm' });
    const lost = await payWithCard(REDSYS_TEST, INPUT).catch((error: unknown) => error);
    expect(lost).toBeInstanceOf(RedsysApiError);
    expect(lost instanceof RedsysApiError && lost.unclear).toBe(true);
  });

  it('gives EMV 3DS’s colour depths', () => {
    expect(colorDepth(24)).toBe('24');
    expect(colorDepth(30)).toBe('24');
    expect(colorDepth(64)).toBe('48');
    expect(colorDepth(0)).toBe('1');
  });
});

describe('dropping a reference', () => {
  it('sends type 44 with the reference, and counts one already gone as dropped', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await answer({ Ds_Response: '0000', Ds_TransactionType: '44' }))
      .mockResolvedValueOnce(Response.json({ errorCode: 'SIS0467' }))
      .mockResolvedValueOnce(Response.json({ errorCode: 'SIS0042' }));
    await dropCard(REDSYS_TEST, ORDER, REFERENCE);
    expect(sent(fetchMock, 0).raw).toEqual({
      DS_MERCHANT_ORDER: ORDER,
      DS_MERCHANT_MERCHANTCODE: '999008881',
      DS_MERCHANT_TERMINAL: '1',
      DS_MERCHANT_TRANSACTIONTYPE: '44',
      DS_MERCHANT_IDENTIFIER: REFERENCE,
    });
    await dropCard(REDSYS_TEST, ORDER, REFERENCE);
    await expect(dropCard(REDSYS_TEST, ORDER, REFERENCE)).rejects.toBeInstanceOf(RedsysApiError);
  });
});

describe('kept cards on the form and in notifications', () => {
  it('asks for a reference as a stored credential’s first use, or pays with one', async () => {
    expect(cardFields({ kind: 'save' })).toEqual({
      DS_MERCHANT_IDENTIFIER: 'REQUIRED',
      DS_MERCHANT_COF_INI: 'S',
      DS_MERCHANT_COF_TYPE: 'C',
    });
    const form = await signedForm(REDSYS_TEST, REDSYS_TEST.hosts.form, {
      order: ORDER,
      amountCents: cents(300),
      description: 'Quina Musical',
      merchantData: 'pay_01test',
      urlOk: 'https://comandes.example.org/ok',
      urlKo: 'https://comandes.example.org/ko',
      merchantUrl: 'https://comandes.example.org/v1/redsys/notifications',
      card: { kind: 'use', reference: REFERENCE },
    });
    expect(decodeParameters(form.fields.Ds_MerchantParameters)).toMatchObject({
      ds_merchant_identifier: REFERENCE,
      ds_merchant_cof_ini: 'N',
      ds_merchant_cof_type: 'C',
    });
  });

  it('reads the card from a paid result, and nothing from a refused one', () => {
    const result = RedsysResult.parse({
      ds_order: ORDER,
      ds_merchantcode: '999008881',
      ds_terminal: '1',
      ds_transactiontype: '0',
      ds_response: '0000',
      ds_merchant_identifier: REFERENCE,
      ds_expirydate: '4912',
      ds_card_number: '454881******1156',
      ds_card_brand: '2',
      ds_merchant_cof_txnid: '2512180000001',
    });
    expect(keptCardOf(result)).toEqual({
      reference: REFERENCE,
      expiry: '2049-12',
      brand: 'mastercard',
      last4: '1156',
      cofTxnid: '2512180000001',
    });
    expect(keptCardOf({ ...result, ds_response: '0190' })).toBeUndefined();
    expect(keptCardOf({ ...result, ds_merchant_identifier: 'REQUIRED' })).toBeUndefined();
    expect(keptCardOf({ ...result, ds_expirydate: undefined })).toBeUndefined();
  });
});

describe('paying with a card typed in our own form', () => {
  const { reference: _reference, cofTxnid: _cofTxnid, ...common } = INPUT;
  const FORM = { ...common, operationId: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0', saveCard: false };
  /** What sis-t answered on 23 Dec 2026 for a card that needs its bank's check. */
  const challenge = () =>
    answer({
      Ds_Amount: '300',
      Ds_Currency: '978',
      Ds_EMV3DS: {
        threeDSInfo: 'ChallengeRequest',
        protocolVersion: '2.2.0',
        acsURL: 'https://sis-d.redsys.es/sis-simulador-web/authenticationRequest.jsp',
        creq: 'eyJ0aHJlZURTU2VydmVyVHJhbnNJRCI6ImM3NjFhY2JmIn0',
      },
    });

  it('sends Redsys’s id for the card in its place, and asks for the low-value exemption the terminal lists', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await answer({ Ds_Amount: '300', Ds_Response: '0000', Ds_AuthorisationCode: '149646' }));
    expect(await payWithForm(REDSYS_TEST, FORM)).toMatchObject({ kind: 'paid', amountCents: 300, authCode: '149646' });
    expect(sent(fetchMock, 0).raw).toMatchObject({
      DS_MERCHANT_IDOPER: FORM.operationId,
      DS_MERCHANT_EXCEP_SCA: 'Y',
      DS_MERCHANT_EMV3DS: { threeDSInfo: 'CardData' },
    });
    const { raw } = sent(fetchMock, 1);
    expect(raw).toMatchObject({
      DS_MERCHANT_ORDER: ORDER,
      DS_MERCHANT_IDOPER: FORM.operationId,
      DS_MERCHANT_EXCEP_SCA: 'LWV',
      DS_MERCHANT_EMV3DS: { threeDSInfo: 'AuthenticationData', notificationURL: FORM.notificationUrl },
    });
    expect(raw).not.toHaveProperty('DS_MERCHANT_IDENTIFIER');
  });

  it.each([
    ['above 30 €', { amountCents: cents(3001) }, undefined],
    ['when the terminal doesn’t list it', {}, 'TRA[30.0];COR'],
    ['when keeping the card', { saveCard: true }, undefined],
  ])('asks for no exemption %s', async (_when, change, exemptions) => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started(exemptions))
      .mockResolvedValueOnce(await answer({ Ds_Response: '0000' }));
    await payWithForm(REDSYS_TEST, { ...FORM, ...change });
    expect(sent(fetchMock, 1).raw).not.toHaveProperty('DS_MERCHANT_EXCEP_SCA');
  });

  it('asks Redsys to keep the card when the customer ticked it, and hands over the bank’s check', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await challenge());
    expect(await payWithForm(REDSYS_TEST, { ...FORM, saveCard: true })).toEqual({
      kind: 'check',
      check: {
        acsUrl: 'https://sis-d.redsys.es/sis-simulador-web/authenticationRequest.jsp',
        creq: 'eyJ0aHJlZURTU2VydmVyVHJhbnNJRCI6ImM3NjFhY2JmIn0',
        protocolVersion: '2.2.0',
      },
    });
    expect(sent(fetchMock, 1).raw).toMatchObject({
      DS_MERCHANT_IDENTIFIER: 'REQUIRED',
      DS_MERCHANT_COF_INI: 'S',
      DS_MERCHANT_COF_TYPE: 'C',
    });
  });

  it('ends the payment with the bank’s answer, on the same number and id', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await answer({ Ds_Amount: '300', Ds_Response: '0000', Ds_AuthorisationCode: '5' }));
    const { browser: _browser, notificationUrl: _notificationUrl, ...rest } = FORM;
    const ended = await finishCheck(REDSYS_TEST, { ...rest, protocolVersion: '2.2.0', cres: 'eyJ9' });
    expect(ended).toMatchObject({ kind: 'paid', amountCents: 300, authCode: '5' });
    const only = sent(fetchMock, 0);
    expect(only.url).toBe('https://sis-t.redsys.es:25443/sis/rest/trataPeticionREST');
    expect(only.raw).toMatchObject({
      DS_MERCHANT_ORDER: ORDER,
      DS_MERCHANT_AMOUNT: '300',
      DS_MERCHANT_IDOPER: FORM.operationId,
      DS_MERCHANT_EMV3DS: { threeDSInfo: 'ChallengeResponse', protocolVersion: '2.2.0', cres: 'eyJ9' },
    });
  });

  it.each([
    ['an address too long', { acsURL: `https://acs.example.org/${'a'.repeat(2100)}`, creq: 'eyJ9' }],
    ['a request too long', { acsURL: 'https://acs.example.org/', creq: 'a'.repeat(20_000) }],
    ['no address', { creq: 'eyJ9' }],
    ['an address that isn’t https', { acsURL: 'http://acs.example.org/', creq: 'eyJ9' }],
  ])('a check we can’t run (%s) goes to Redsys’s page, and a kept card’s is its page’s as ever', async (_what, odd) => {
    const oddChallenge = () =>
      answer({
        Ds_Amount: '300',
        Ds_EMV3DS: { threeDSInfo: 'ChallengeRequest', protocolVersion: '2.2.0', ...odd },
      });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await oddChallenge())
      .mockResolvedValueOnce(await started())
      .mockResolvedValueOnce(await oddChallenge());
    expect(await payWithForm(REDSYS_TEST, FORM)).toMatchObject({ kind: 'bankPage' });
    expect(await payWithCard(REDSYS_TEST, INPUT)).toEqual({ kind: 'confirm', why: 'challenge' });
  });

  it('reads each other answer: refused, no 3-D Secure 2, a lost one', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    // What sis-t says of an answer the bank never gave (23 Dec 2026).
    fetchMock.mockResolvedValueOnce(Response.json({ errorCode: 'SIS0593' }));
    const { browser: _browser, notificationUrl: _notificationUrl, ...rest } = FORM;
    expect(await finishCheck(REDSYS_TEST, { ...rest, protocolVersion: '2.2.0', cres: 'eyJ9' })).toEqual({
      kind: 'refused',
      code: 'SIS0593',
    });
    fetchMock.mockResolvedValueOnce(await answer({ Ds_EMV3DS: { protocolVersion: 'NO_3DS_v2' } }));
    expect(await payWithForm(REDSYS_TEST, FORM)).toMatchObject({ kind: 'bankPage' });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await payWithForm(REDSYS_TEST, FORM)).toMatchObject({ kind: 'bankPage' });
    fetchMock.mockResolvedValueOnce(await started()).mockRejectedValueOnce(new Error('timeout'));
    await expect(payWithForm(REDSYS_TEST, FORM)).rejects.toMatchObject({ unclear: true });
    fetchMock.mockResolvedValueOnce(await started()).mockResolvedValueOnce(await answer({ Ds_Response: '0190' }));
    expect(await payWithForm(REDSYS_TEST, FORM)).toEqual({ kind: 'refused', code: '0190' });
  });
});
