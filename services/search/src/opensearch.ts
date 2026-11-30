// OpenSearch over its REST API with `fetch` (docs/design/search.md §6): no client library. An
// unreachable cluster, a timeout or a 5xx becomes 503 SEARCH_UNAVAILABLE; any other refusal is
// an OpenSearchError for the caller to handle or let through as a bug.
import { AppError } from '@platform/kernel';

/** One request as it will be sent; a signer may add headers (SigV4 in AWS). */
export interface OpenSearchRequest {
  method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/**
 * Signs a request before it is sent. The AWS domain needs SigV4 (service `es`): the owner
 * supplies a signer built on `@aws-sdk/signature-v4` and the task role's credentials, and passes
 * it to `createOpenSearch` in server.ts and rebuild.ts. Locally nothing is signed.
 */
export type RequestSigner = (request: OpenSearchRequest) => Promise<OpenSearchRequest>;

export interface OpenSearchOptions {
  url: string;
  fetch?: typeof fetch;
  sign?: RequestSigner;
  /** Per request; queries pass a shorter one. Defaults to 30 seconds. */
  timeoutMs?: number;
}

export interface CallOptions {
  /** Statuses returned to the caller instead of thrown, e.g. 404 for "no such index". */
  allow?: readonly number[];
  /** Sends `body` as newline-delimited JSON (the bulk API): one line per element. */
  ndjson?: boolean;
  timeoutMs?: number;
}

export interface OpenSearchResponse<T> {
  status: number;
  body: T;
}

export interface OpenSearch {
  call<T = unknown>(
    method: OpenSearchRequest['method'],
    path: string,
    body?: unknown,
    options?: CallOptions,
  ): Promise<OpenSearchResponse<T>>;
}

/**
 * A refusal OpenSearch explained, e.g. `resource_already_exists_exception`, with the reasons of
 * its root causes (a shard's refusal under `search_phase_execution_exception`).
 */
export class OpenSearchError extends Error {
  override readonly name = 'OpenSearchError';
  constructor(
    readonly status: number,
    readonly type: string,
    readonly reason: string,
    readonly causes: readonly string[] = [],
  ) {
    super(`OpenSearch ${status} ${type}: ${[reason, ...causes].join('; ')}`);
  }
}

interface ErrorBody {
  type?: string;
  reason?: string;
  root_cause?: { reason?: string }[];
  caused_by?: { reason?: string };
}

/** The reasons under a refusal, without repeats. */
function causesOf(error: ErrorBody | undefined): string[] {
  const reasons = (error?.root_cause ?? []).map((cause) => cause.reason);
  reasons.push(error?.caused_by?.reason);
  const found = reasons.filter((reason): reason is string => typeof reason === 'string');
  return [...new Set(found)].filter((reason) => reason !== error?.reason);
}

export const searchUnavailable = () =>
  new AppError('SEARCH_UNAVAILABLE', 503, 'Search is unavailable. Try again shortly.');

/** Statuses that mean the cluster is down, overloaded or still starting. */
const UNAVAILABLE = new Set([429, 502, 503, 504]);

function encode(body: unknown, ndjson: boolean): string | undefined {
  if (body === undefined) return undefined;
  if (!ndjson) return JSON.stringify(body);
  return `${(body as unknown[]).map((line) => JSON.stringify(line)).join('\n')}\n`;
}

/** OpenSearch answers JSON; anything else (a proxy's page) is kept out of the way. */
function parseJson(text: string): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export function createOpenSearch(options: OpenSearchOptions): OpenSearch {
  const base = options.url.replace(/\/+$/, '');
  const send = options.fetch ?? fetch;
  return {
    async call<T>(
      method: OpenSearchRequest['method'],
      path: string,
      body?: unknown,
      call: CallOptions = {},
    ): Promise<OpenSearchResponse<T>> {
      const payload = encode(body, call.ndjson === true);
      let request: OpenSearchRequest = {
        method,
        url: `${base}${path}`,
        headers: {
          accept: 'application/json',
          ...(payload === undefined
            ? {}
            : { 'content-type': call.ndjson ? 'application/x-ndjson' : 'application/json' }),
        },
        ...(payload === undefined ? {} : { body: payload }),
      };
      if (options.sign) request = await options.sign(request);

      let response: Response;
      try {
        response = await send(request.url, {
          method: request.method,
          headers: request.headers,
          ...(request.body === undefined ? {} : { body: request.body }),
          signal: AbortSignal.timeout(call.timeoutMs ?? options.timeoutMs ?? 30_000),
        });
      } catch {
        // Connection refused, DNS, TLS or the timeout: the cluster is not there for us.
        throw searchUnavailable();
      }
      if (response.status >= 500 || UNAVAILABLE.has(response.status)) throw searchUnavailable();
      const text = method === 'HEAD' ? '' : await response.text();
      const parsed = parseJson(text) as T;
      if (response.ok || call.allow?.includes(response.status)) {
        return { status: response.status, body: parsed };
      }
      const error = (parsed as { error?: ErrorBody }).error;
      throw new OpenSearchError(
        response.status,
        error?.type ?? 'unknown',
        error?.reason ?? (text.slice(0, 200) || response.statusText),
        causesOf(error),
      );
    },
  };
}
