// How a webhook leaves core-api (docs/design/seller-api.md W1, §5.3): the host is resolved here,
// every address checked, and the request connects to the checked address itself (no second
// lookup, so DNS rebinding cannot reach a private address). No redirect is followed, the answer
// is read up to 1 KB, and the whole attempt has a deadline. Tests use a fake transport.
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isIP } from 'node:net';
import { isPublicAddress } from './webhook-signing';

export interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  /** A development-only host (WEBHOOK_INSECURE_HOSTS): plain HTTP and local addresses allowed. */
  insecure: boolean;
}

export interface WebhookResponse {
  statusCode: number;
  /** The first characters of the answer, for the delivery log. */
  snippet: string;
}

/** A failed attempt with no HTTP answer; `code` goes into the log. */
export class WebhookSendError extends Error {
  constructor(
    readonly code:
      | 'timeout'
      | 'refused_address'
      | 'dns_failed'
      | 'connection_failed'
      | 'tls_failed'
      | 'invalid_url',
  ) {
    super(code);
    this.name = 'WebhookSendError';
  }
}

export type WebhookTransport = (request: WebhookRequest) => Promise<WebhookResponse>;

type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

const MAX_ANSWER_BYTES = 1024;
const SNIPPET_CHARS = 500;

/** Every address the host resolves to, checked (W1); the one to connect to. */
export async function safeAddress(
  host: string,
  insecure: boolean,
  resolve: Resolve,
): Promise<{ address: string; family: 4 | 6 }> {
  const bare = host.replace(/^\[|\]$/g, '');
  const literal = isIP(bare);
  const found = literal
    ? [{ address: bare, family: literal }]
    : await resolve(bare).catch(() => {
        throw new WebhookSendError('dns_failed');
      });
  if (found.length === 0) throw new WebhookSendError('dns_failed');
  if (!insecure && found.some((a) => !isPublicAddress(a.address))) {
    throw new WebhookSendError('refused_address');
  }
  const first = found[0]!;
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}

/** The work, or a timeout when the deadline passes first. */
function withinDeadline<T>(work: Promise<T>, deadline: AbortSignal): Promise<T> {
  if (deadline.aborted) return Promise.reject(new WebhookSendError('timeout'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new WebhookSendError('timeout'));
    deadline.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        deadline.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        deadline.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

const systemResolve: Resolve = (host) => dnsLookup(host, { all: true, verbatim: true });

/** The real transport: node's http(s) pinned to the checked address. */
export function pinnedTransport(options: { resolve?: Resolve } = {}): WebhookTransport {
  const resolve = options.resolve ?? systemResolve;
  return async (request) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      throw new WebhookSendError('invalid_url');
    }
    const secure = url.protocol === 'https:';
    if (!secure && !request.insecure) throw new WebhookSendError('invalid_url');
    const deadline = AbortSignal.timeout(request.timeoutMs);
    // The lookup counts against the attempt's deadline too: a slow resolver cannot hold the sender.
    const { address, family } = await withinDeadline(
      safeAddress(url.hostname, request.insecure, resolve),
      deadline,
    );
    const lookup: LookupFunction = (_host, opts, callback) => {
      if ((opts as { all?: boolean }).all) {
        (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
          { address, family },
        ]);
      } else callback(null, address, family);
    };
    return new Promise<WebhookResponse>((resolveAnswer, reject) => {
      const client = secure ? https : http;
      const req = client.request(
        {
          protocol: url.protocol,
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          port: url.port || (secure ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          headers: { ...request.headers, 'content-length': Buffer.byteLength(request.body) },
          lookup,
          signal: deadline,
          agent: false,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const finish = () => {
            const text = Buffer.concat(chunks).subarray(0, MAX_ANSWER_BYTES).toString('utf8');
            resolveAnswer({
              statusCode: res.statusCode ?? 0,
              snippet: text.slice(0, SNIPPET_CHARS),
            });
          };
          res.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size >= MAX_ANSWER_BYTES) {
              finish();
              res.destroy();
            }
          });
          res.on('end', finish);
          res.on('error', () => finish());
        },
      );
      req.on('error', (error: NodeJS.ErrnoException) => {
        if (deadline.aborted || error.name === 'AbortError') {
          reject(new WebhookSendError('timeout'));
        } else if (
          /CERT|SSL|TLS/i.test(error.code ?? '') ||
          /certificate|ssl/i.test(error.message)
        ) {
          reject(new WebhookSendError('tls_failed'));
        } else reject(new WebhookSendError('connection_failed'));
      });
      req.end(request.body);
    });
  };
}
