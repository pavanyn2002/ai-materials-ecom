// The GSP adapter against a fake NIC-shaped API (docs/design/adaptability.md §4.4, R3-18): it
// authenticates each registration with the credentials it reads by secret name, registers,
// reports a duplicate as one, finds a document by its details, cancels, renews a token the IRP no
// longer takes, and waits (never guesses) without credentials or while the GSP is down.
import { describe, expect, it } from 'vitest';
import { envSecrets, GSP_SECRET_NAMES, GspEInvoiceProvider, nicTime } from '../src/einvoice/gsp';
import type { IrpPayload } from '../src/einvoice/payload';
import { EInvoiceRefusal, EInvoiceUnavailable } from '../src/einvoice/types';

const GSTIN = '29AAAAA0000A1Z5';
const IRN = 'ab'.repeat(32);
const NOW = new Date('2026-10-13T06:00:00.000Z');

const SECRETS = {
  [GSP_SECRET_NAMES.clientId]: 'gsp-client',
  [GSP_SECRET_NAMES.clientSecret]: 'gsp-secret',
  [GSP_SECRET_NAMES.users]: JSON.stringify({ [GSTIN]: { username: 'irp-user', password: 'pw' } }),
};

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A GSP that answers each path from a queue of NIC envelopes (or HTTP statuses). */
function fakeGsp(answers: Record<string, (unknown | number)[]>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      method: init?.method ?? 'GET',
      url,
      headers: init?.headers as Record<string, string>,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    const path = new URL(url).pathname;
    const answer = answers[path]?.shift();
    if (answer === undefined) throw new Error(`no answer for ${path}`);
    if (typeof answer === 'number') return new Response('{}', { status: answer });
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const AUTH = { Status: 1, Data: { AuthToken: 'tok-1', TokenExpiry: '2026-10-13 17:30:00' } };
const REGISTERED = {
  Status: 1,
  // Some GSPs answer `Data` as JSON text.
  Data: JSON.stringify({
    AckNo: 112610000000001,
    AckDt: '2026-10-13 11:30:00',
    Irn: IRN,
    SignedInvoice: 'h.i.s',
    SignedQRCode: 'h.q.s',
    Status: 'ACT',
  }),
};
const payload = {
  Version: '1.1',
  DocDtls: { Typ: 'INV', No: 'CM/2627/000001', Dt: '13/10/2026' },
} as unknown as IrpPayload;

const provider = (fetchImpl: typeof fetch, secrets: Record<string, string> = SECRETS) =>
  new GspEInvoiceProvider({
    baseUrl: 'https://gsp.test/',
    secrets: envSecrets(secrets),
    fetch: fetchImpl,
    now: () => NOW,
  });

describe('the GSP adapter', () => {
  it('authenticates once, registers, and reads the IRP’s answer', async () => {
    const gsp = fakeGsp({
      '/eivital/v1.04/auth': [AUTH],
      '/eicore/v1.03/Invoice': [REGISTERED, REGISTERED],
    });
    const irp = provider(gsp.fetchImpl);
    const registration = await irp.register(payload, { gstin: GSTIN });
    expect(registration).toEqual({
      irn: IRN,
      ackNo: '112610000000001',
      ackAt: NOW,
      signedQr: 'h.q.s',
      signedInvoice: 'h.i.s',
    });
    await irp.register(payload, { gstin: GSTIN });
    expect(gsp.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /eivital/v1.04/auth',
      'POST /eicore/v1.03/Invoice',
      'POST /eicore/v1.03/Invoice',
    ]);
    expect(gsp.calls[0]?.headers).toMatchObject({
      client_id: 'gsp-client',
      client_secret: 'gsp-secret',
      gstin: GSTIN,
      user_name: 'irp-user',
      password: 'pw',
    });
    expect(gsp.calls[1]?.headers).toMatchObject({ gstin: GSTIN, authtoken: 'tok-1' });
    expect(gsp.calls[1]?.body).toEqual(payload);
  });

  it('reports a duplicate, finds a document by its details, and cancels', async () => {
    const gsp = fakeGsp({
      '/eivital/v1.04/auth': [AUTH],
      '/eicore/v1.03/Invoice': [
        { Status: 0, ErrorDetails: [{ ErrorCode: '2150', ErrorMessage: 'Duplicate IRN' }] },
      ],
      '/eicore/v1.03/Invoice/irnbydocdetails': [
        REGISTERED,
        { Status: 0, ErrorDetails: [{ ErrorCode: '2148', ErrorMessage: 'Not available' }] },
      ],
      '/eicore/v1.03/Invoice/Cancel': [
        { Status: 1, Data: { Irn: IRN, CancelDate: '2026-10-13 12:00:00' } },
        { Status: 0, ErrorDetails: [{ ErrorCode: '2270', ErrorMessage: 'Time limit crossed' }] },
      ],
    });
    const irp = provider(gsp.fetchImpl);
    const refused = await irp.register(payload, { gstin: GSTIN }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(EInvoiceRefusal);
    expect((refused as EInvoiceRefusal).duplicate).toBe(true);

    const ref = {
      gstin: GSTIN,
      docType: 'INV' as const,
      docNo: 'CM/2627/000001',
      docDate: '13/10/2026',
    };
    expect((await irp.fetch(ref))?.irn).toBe(IRN);
    const asked = new URL(gsp.calls.at(-1)!.url);
    expect(Object.fromEntries(asked.searchParams)).toEqual({
      doctype: 'INV',
      docnum: 'CM/2627/000001',
      docdate: '13/10/2026',
    });
    expect(await irp.fetch(ref)).toBeNull();

    const cancel = {
      gstin: GSTIN,
      irn: IRN,
      reason: 'order_cancelled' as const,
      remark: 'Order void',
    };
    expect(await irp.cancel(cancel)).toEqual({
      irn: IRN,
      cancelledAt: new Date('2026-10-13T06:30:00.000Z'),
    });
    expect(gsp.calls.at(-1)?.body).toEqual({ Irn: IRN, CnlRsn: '3', CnlRem: 'Order void' });
    const late = await irp.cancel(cancel).catch((e: unknown) => e);
    expect((late as EInvoiceRefusal).errors).toEqual([
      { code: '2270', message: 'Time limit crossed' },
    ]);
  });

  it('reads the IRN a duplicate names, asks by it after two days, and sees a cancelled one', async () => {
    const byIrn = `/eicore/v1.03/Invoice/irn/${IRN}`;
    const cancelled = JSON.parse(REGISTERED.Data) as Record<string, unknown>;
    const gsp = fakeGsp({
      '/eivital/v1.04/auth': [AUTH],
      '/eicore/v1.03/Invoice': [
        {
          Status: 0,
          ErrorDetails: [{ ErrorCode: '2150', ErrorMessage: 'Duplicate IRN' }],
          InfoDtls: [
            {
              InfCd: 'DUPIRN',
              Desc: { AckNo: 112610000000001, AckDt: '2026-10-13 11:30:00', Irn: IRN },
            },
          ],
        },
      ],
      '/eicore/v1.03/Invoice/irnbydocdetails': [
        { Status: 0, ErrorDetails: [{ ErrorCode: '2283', ErrorMessage: 'More than 2 days' }] },
        { Status: 0, ErrorDetails: [{ ErrorCode: '2283', ErrorMessage: 'More than 2 days' }] },
      ],
      [byIrn]: [
        REGISTERED,
        { Status: 1, Data: { ...cancelled, Status: 'CNL', CancelDate: '2026-10-13 12:00:00' } },
      ],
    });
    const irp = provider(gsp.fetchImpl);
    const refused = (await irp
      .register(payload, { gstin: GSTIN })
      .catch((e: unknown) => e)) as EInvoiceRefusal;
    expect(refused.duplicateOf).toEqual({ irn: IRN, ackNo: '112610000000001', ackAt: NOW });

    const ref = {
      gstin: GSTIN,
      docType: 'INV' as const,
      docNo: 'CM/2627/000001',
      docDate: '13/10/2026',
      irn: IRN,
    };
    expect(await irp.fetch(ref)).toMatchObject({ irn: IRN, signedQr: 'h.q.s' });
    expect(await irp.fetch(ref)).toMatchObject({
      irn: IRN,
      cancelledAt: new Date('2026-10-13T06:30:00.000Z'),
    });
  });

  it('renews a token the IRP no longer takes, once', async () => {
    const gsp = fakeGsp({
      '/eivital/v1.04/auth': [AUTH, { ...AUTH, Data: { ...AUTH.Data, AuthToken: 'tok-2' } }],
      '/eicore/v1.03/Invoice': [
        { Status: 0, ErrorDetails: [{ ErrorCode: '1005', ErrorMessage: 'Invalid Token' }] },
        REGISTERED,
      ],
    });
    expect((await provider(gsp.fetchImpl).register(payload, { gstin: GSTIN })).irn).toBe(IRN);
    expect(gsp.calls.at(-1)?.headers).toMatchObject({ authtoken: 'tok-2' });
  });

  it('waits without its credentials, and while the GSP is down', async () => {
    const none = fakeGsp({});
    const missing = await provider(none.fetchImpl, {})
      .register(payload, { gstin: GSTIN })
      .catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(EInvoiceUnavailable);
    expect((missing as EInvoiceUnavailable).code).toBe('EINVOICE_CREDENTIALS_MISSING');
    expect(none.calls).toHaveLength(0);

    const otherGstin = await provider(none.fetchImpl)
      .register(payload, { gstin: '27AAPFU0939F1ZV' })
      .catch((e: unknown) => e);
    expect((otherGstin as EInvoiceUnavailable).code).toBe('EINVOICE_CREDENTIALS_MISSING');

    const down = fakeGsp({ '/eivital/v1.04/auth': [AUTH], '/eicore/v1.03/Invoice': [503] });
    const outage = await provider(down.fetchImpl)
      .register(payload, { gstin: GSTIN })
      .catch((e: unknown) => e);
    expect((outage as EInvoiceUnavailable).code).toBe('GSP_UNAVAILABLE');

    const refusedAuth = fakeGsp({
      '/eivital/v1.04/auth': [
        { Status: 0, ErrorDetails: [{ ErrorCode: '1002', ErrorMessage: 'Invalid user' }] },
      ],
    });
    const auth = await provider(refusedAuth.fetchImpl)
      .register(payload, { gstin: GSTIN })
      .catch((e: unknown) => e);
    expect((auth as EInvoiceUnavailable).code).toBe('EINVOICE_CREDENTIALS_REFUSED');
  });

  it('keeps its credentials on HTTPS to the GSP alone, and reads no answer past its bound', async () => {
    expect(
      () => new GspEInvoiceProvider({ baseUrl: 'http://gsp.test/', secrets: envSecrets(SECRETS) }),
    ).toThrow(/HTTPS/);

    const redirects: RequestInit['redirect'][] = [];
    const huge = (async (_input: string | URL | Request, init?: RequestInit) => {
      redirects.push(init?.redirect);
      return new Response(JSON.stringify({ Status: 1, Data: 'x'.repeat(5 * 1024 * 1024) }));
    }) as typeof fetch;
    const answer = await provider(huge)
      .register(payload, { gstin: GSTIN })
      .catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(EInvoiceUnavailable);
    expect((answer as EInvoiceUnavailable).code).toBe('GSP_UNAVAILABLE');
    // A redirect would carry the credentials' headers elsewhere: the adapter never follows one.
    expect(redirects).toEqual(['error']);
  });

  it('reads NIC’s times as IST', () => {
    expect(nicTime('2026-10-13 11:30:00')).toEqual(NOW);
    expect(() => nicTime('soon')).toThrow();
  });
});
