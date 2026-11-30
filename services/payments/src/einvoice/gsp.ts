// A GSP adapter for the IRP's own API shape (docs/design/adaptability.md §4.4, D39): most GSPs
// relay NIC's e-invoice API (`/eivital/v1.04/auth`, `/eicore/v1.03/Invoice`, `…/Cancel`,
// `…/irnbydocdetails`) with the GSP's client id and secret and each registration's IRP user in
// headers, answering NIC's envelope (`Status`, `Data`, `ErrorDetails`, `InfoDtls`). The GSP is the
// owner's choice (D39); this adapter takes its base URL from configuration and its credentials by
// secret name (`GSP_SECRET_NAMES`, adaptability.md §8), read when first needed and never logged.
// Without them a call waits (EINVOICE_CREDENTIALS_MISSING) rather than guess.
import { z } from 'zod';
import type { IrpPayload } from './payload';
import {
  CANCEL_REASONS,
  EInvoiceRefusal,
  EInvoiceUnavailable,
  type CancelReason,
  type DocumentRef,
  type DuplicateOf,
  type EInvoiceProvider,
  type IrnRegistration,
  type IrpError,
} from './types';

/** The secrets the adapter reads, by name: the GSP's API client and each GSTIN's IRP user. */
export const GSP_SECRET_NAMES = {
  clientId: 'EINVOICE_GSP_CLIENT_ID',
  clientSecret: 'EINVOICE_GSP_CLIENT_SECRET',
  /** JSON: `{"<GSTIN>": {"username": "…", "password": "…"}}`, one IRP user per registration. */
  users: 'EINVOICE_GSP_USERS',
} as const;

/** Reads a secret by name (today the service's secret, injected as env; R3-32's store later). */
export type SecretSource = (name: string) => Promise<string | undefined>;

export interface GspOptions {
  baseUrl: string;
  secrets: SecretSource;
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}

const DEFAULT_TIMEOUT_MS = 15_000;
/** The most of an answer read: a signed invoice of the IRP's 1,000 items is well under it. */
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
/** A token is renewed this long before the GSP says it expires. */
const TOKEN_MARGIN_MS = 5 * 60_000;
/** NIC's codes for a token that is no longer valid: authenticate again, once. */
const TOKEN_INVALID = new Set(['1005', '1004']);
/** NIC's code when it has no IRN for the document details asked. */
const NOT_FOUND = new Set(['2148', '2283']);

const Users = z.record(
  z.string(),
  z.object({ username: z.string().min(1), password: z.string().min(1) }),
);
const ErrorDetails = z
  .array(z.object({ ErrorCode: z.coerce.string(), ErrorMessage: z.string().default('') }))
  .nullish();
const Envelope = z.object({
  Status: z.coerce.number(),
  Data: z.unknown().optional(),
  ErrorDetails,
  /** A duplicate's `[{InfCd: 'DUPIRN', Desc: {AckNo, AckDt, Irn}}]`. */
  InfoDtls: z.unknown().optional(),
});
const IrnPattern = /^[0-9a-f]{64}$/i;
const Registration = z.object({
  AckNo: z.coerce.string(),
  AckDt: z.string(),
  Irn: z.string().regex(IrnPattern),
  SignedInvoice: z.string().min(1),
  SignedQRCode: z.string().min(1),
  /** `ACT`, or `CNL` once cancelled (with `CancelDate` where the GSP relays it). */
  Status: z.string().optional(),
  CancelDate: z.string().nullish(),
});

const Auth = z.object({ AuthToken: z.string().min(1), TokenExpiry: z.string() });
const Cancelled = z.object({ Irn: z.string(), CancelDate: z.string() });

/** NIC's `yyyy-MM-dd HH:mm:ss`, in IST. */
export function nicTime(value: string): Date {
  const at = new Date(`${value.trim().replace(' ', 'T')}+05:30`);
  if (Number.isNaN(at.getTime())) throw new Error(`unreadable IRP time ${value}`);
  return at;
}

/** An answer's JSON, read up to MAX_ANSWER_BYTES; null when larger, cut short or not JSON. */
async function jsonOf(res: Response): Promise<unknown> {
  if (Number(res.headers.get('content-length')) > MAX_ANSWER_BYTES || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_ANSWER_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/** `Data` may come as an object or as JSON text, depending on the GSP. */
const dataOf = (data: unknown): unknown => {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return data;
  }
};

/** A registration as the IRP answers it; a cancelled one's time is when we learnt it, if unsaid. */
const registrationOf = (data: unknown, now: Date): IrnRegistration => {
  const r = Registration.parse(dataOf(data));
  const cancelled = r.Status?.toUpperCase() === 'CNL';
  return {
    irn: r.Irn.toLowerCase(),
    ackNo: r.AckNo,
    ackAt: nicTime(r.AckDt),
    signedQr: r.SignedQRCode,
    signedInvoice: r.SignedInvoice,
    ...(cancelled ? { cancelledAt: r.CancelDate ? nicTime(r.CancelDate) : now } : {}),
  };
};

const Duplicate = z.object({
  InfCd: z.literal('DUPIRN'),
  Desc: z.preprocess(
    dataOf,
    z.object({ AckNo: z.coerce.string(), AckDt: z.string(), Irn: z.string().regex(IrnPattern) }),
  ),
});

/** The IRN and acknowledgement a duplicate (2150) names, when its `InfoDtls` carries them. */
function duplicateOf(answer: z.infer<typeof Envelope>): DuplicateOf | undefined {
  const infos = dataOf(answer.InfoDtls);
  if (!Array.isArray(infos)) return undefined;
  for (const info of infos as unknown[]) {
    const parsed = Duplicate.safeParse(info);
    if (!parsed.success) continue;
    const { Irn, AckNo, AckDt } = parsed.data.Desc;
    try {
      return { irn: Irn.toLowerCase(), ackNo: AckNo, ackAt: nicTime(AckDt) };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export class GspEInvoiceProvider implements EInvoiceProvider {
  readonly name = 'gsp';
  private readonly tokens = new Map<string, { token: string; until: number }>();
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: GspOptions) {
    // The client secret, IRP password and token travel in headers: never over plain HTTP.
    if (!/^https:\/\//i.test(options.baseUrl)) {
      throw new Error('The GSP is reached over HTTPS only (EINVOICE_GSP_BASE_URL).');
    }
    this.fetchImpl = options.fetch ?? fetch;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async secret(name: string): Promise<string> {
    const value = await this.options.secrets(name);
    if (!value) {
      throw new EInvoiceUnavailable(
        'EINVOICE_CREDENTIALS_MISSING',
        `The GSP's credential ${name} is not set.`,
      );
    }
    return value;
  }

  private async user(gstin: string) {
    const text = await this.secret(GSP_SECRET_NAMES.users);
    let users: unknown;
    try {
      users = JSON.parse(text);
    } catch {
      users = null;
    }
    const parsed = Users.safeParse(users);
    const user = parsed.success ? parsed.data[gstin] : undefined;
    if (!user) {
      throw new EInvoiceUnavailable(
        'EINVOICE_CREDENTIALS_MISSING',
        `No IRP user is set for the registration ${gstin}.`,
      );
    }
    return user;
  }

  private async client() {
    return {
      client_id: await this.secret(GSP_SECRET_NAMES.clientId),
      client_secret: await this.secret(GSP_SECRET_NAMES.clientSecret),
    };
  }

  /** One HTTP call; an outage or an unreadable answer is EInvoiceUnavailable. */
  private async send(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<z.infer<typeof Envelope>> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // A redirect would carry the credentials' headers to wherever it points: refused.
        redirect: 'error',
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new EInvoiceUnavailable('GSP_UNAVAILABLE', `The GSP did not answer ${operation}.`, {
        cause: error,
      });
    }
    // The IRP user or the GSP's client refused outright (some GSPs answer auth so).
    if (operation === 'auth' && (res.status === 401 || res.status === 403)) {
      throw new EInvoiceUnavailable(
        'EINVOICE_CREDENTIALS_REFUSED',
        `The GSP refused the credentials (HTTP ${res.status}).`,
      );
    }
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel().catch(() => undefined);
      throw new EInvoiceUnavailable('GSP_UNAVAILABLE', `The GSP answered ${res.status}.`);
    }
    const parsed = Envelope.safeParse(await jsonOf(res));
    if (!parsed.success) {
      throw new EInvoiceUnavailable(
        'GSP_UNAVAILABLE',
        `The GSP's answer to ${operation} is unreadable (HTTP ${res.status}).`,
      );
    }
    return parsed.data;
  }

  private async token(gstin: string, renew = false): Promise<string> {
    const held = this.tokens.get(gstin);
    if (held && !renew && held.until > this.now().getTime()) return held.token;
    const user = await this.user(gstin);
    const answer = await this.send('auth', 'GET', '/eivital/v1.04/auth', {
      ...(await this.client()),
      gstin,
      user_name: user.username,
      password: user.password,
    });
    const auth = answer.Status === 1 ? Auth.safeParse(dataOf(answer.Data)) : undefined;
    if (!auth?.success) {
      throw new EInvoiceUnavailable(
        'EINVOICE_CREDENTIALS_REFUSED',
        `The IRP did not authenticate the registration ${gstin}.`,
      );
    }
    let until = this.now().getTime() + 60 * 60_000;
    try {
      until = nicTime(auth.data.TokenExpiry).getTime() - TOKEN_MARGIN_MS;
    } catch {
      // An unreadable expiry: the token is kept an hour (NIC's tokens last six).
    }
    this.tokens.set(gstin, { token: auth.data.AuthToken, until });
    return auth.data.AuthToken;
  }

  /** An authenticated call; a token the IRP no longer takes is renewed once. */
  private async call(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    gstin: string,
    body?: unknown,
  ): Promise<z.infer<typeof Envelope>> {
    const attempt = async (renew: boolean) => {
      const user = await this.user(gstin);
      return this.send(
        operation,
        method,
        path,
        {
          ...(await this.client()),
          gstin,
          user_name: user.username,
          authtoken: await this.token(gstin, renew),
        },
        body,
      );
    };
    const first = await attempt(false);
    if (first.Status === 1 || !errorsOf(first).some((e) => TOKEN_INVALID.has(e.code))) {
      return first;
    }
    return attempt(true);
  }

  /**
   * The test connection (adaptability.md §8): a fresh token for the first registration with an
   * IRP user, which proves the GSP's client and that user without registering anything.
   */
  async authenticate(): Promise<void> {
    let users: unknown;
    try {
      users = JSON.parse(await this.secret(GSP_SECRET_NAMES.users));
    } catch (error) {
      if (error instanceof EInvoiceUnavailable) throw error;
      users = null;
    }
    const parsed = Users.safeParse(users);
    const gstin = parsed.success ? Object.keys(parsed.data)[0] : undefined;
    if (!gstin) {
      throw new EInvoiceUnavailable('EINVOICE_CREDENTIALS_MISSING', 'No IRP user is set.');
    }
    await this.token(gstin, true);
  }

  async register(payload: IrpPayload, ctx: { gstin: string }): Promise<IrnRegistration> {
    const answer = await this.call('register', 'POST', '/eicore/v1.03/Invoice', ctx.gstin, payload);
    if (answer.Status === 1) return registrationOf(answer.Data, this.now());
    // A duplicate (2150) names the IRN and its acknowledgement, not the signed QR code: the caller
    // fetches the document (by its details, else by that IRN) for the whole registration.
    throw new EInvoiceRefusal(errorsOf(answer), undefined, duplicateOf(answer));
  }

  async cancel(input: {
    gstin: string;
    irn: string;
    reason: CancelReason;
    remark: string;
  }): Promise<{ irn: string; cancelledAt: Date }> {
    const answer = await this.call('cancel', 'POST', '/eicore/v1.03/Invoice/Cancel', input.gstin, {
      Irn: input.irn,
      CnlRsn: CANCEL_REASONS[input.reason],
      CnlRem: input.remark.slice(0, 100),
    });
    if (answer.Status !== 1) throw new EInvoiceRefusal(errorsOf(answer));
    const done = Cancelled.parse(dataOf(answer.Data));
    return { irn: done.Irn.toLowerCase(), cancelledAt: nicTime(done.CancelDate) };
  }

  async fetch(ref: DocumentRef): Promise<IrnRegistration | null> {
    const query = new URLSearchParams({
      doctype: ref.docType,
      docnum: ref.docNo,
      docdate: ref.docDate,
    });
    const answer = await this.call(
      'fetch',
      'GET',
      `/eicore/v1.03/Invoice/irnbydocdetails?${query.toString()}`,
      ref.gstin,
    );
    if (answer.Status === 1) return registrationOf(answer.Data, this.now());
    const errors = errorsOf(answer);
    if (!errors.some((e) => NOT_FOUND.has(e.code))) throw new EInvoiceRefusal(errors);
    // Not found by its details (2283: registered more than two days ago): asked by its IRN.
    if (!ref.irn || !IrnPattern.test(ref.irn)) return null;
    const path = `/eicore/v1.03/Invoice/irn/${ref.irn}`;
    const byIrn = await this.call('fetch', 'GET', path, ref.gstin);
    if (byIrn.Status === 1) return registrationOf(byIrn.Data, this.now());
    const refused = errorsOf(byIrn);
    if (refused.some((e) => NOT_FOUND.has(e.code))) return null;
    throw new EInvoiceRefusal(refused);
  }
}

function errorsOf(answer: z.infer<typeof Envelope>): IrpError[] {
  const errors = (answer.ErrorDetails ?? []).map((e) => ({
    code: e.ErrorCode,
    message: e.ErrorMessage,
  }));
  return errors.length > 0 ? errors : [{ code: 'IRP_REFUSED', message: 'The IRP refused it.' }];
}

/** Secrets from the environment (the service's secret, as ECS injects it). */
export const envSecrets =
  (env: Record<string, string | undefined> = process.env): SecretSource =>
  async (name) =>
    env[name] || undefined;
