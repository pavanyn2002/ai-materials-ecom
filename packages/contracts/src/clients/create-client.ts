import createClient, { type Client, type ClientOptions } from 'openapi-fetch';

export interface ServiceClientOptions {
  /** Service origin, e.g. `https://identity.internal` or `http://localhost:4001`. */
  baseUrl: string;
  /** Returns the bearer token to send: a user session token or a service JWT. */
  getToken?: () => string | undefined | Promise<string | undefined>;
  /** Returns the current request id so traces and audit rows join up across services. */
  getRequestId?: () => string | undefined;
  /**
   * Returns the X-Forwarded-For of the visitor an app's server is calling for, so per-client
   * limits (sign-in codes, the lead form) count that visitor and not the app (R1-52).
   */
  getForwardedFor?: () => string | undefined | Promise<string | undefined>;
  /** Custom fetch, e.g. `injectFetch(app)` from @platform/testing in contract tests. */
  fetch?: ClientOptions['fetch'];
  /**
   * Abort a request the service has not answered within this many milliseconds (a TimeoutError).
   * Unset: no limit, as before; a service calling another sets it so a stall cannot hold it up.
   */
  timeoutMs?: number;
}

/** Thin typed client over openapi-fetch; per-service factories are generated from it. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- mirrors openapi-fetch's own constraint
export function createServiceClient<Paths extends {}>(
  options: ServiceClientOptions,
): Client<Paths> {
  const client = createClient<Paths>({
    baseUrl: options.baseUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  client.use({
    async onRequest({ request }) {
      const token = await options.getToken?.();
      if (token) request.headers.set('authorization', `Bearer ${token}`);
      const requestId = options.getRequestId?.();
      if (requestId) request.headers.set('x-request-id', requestId);
      const forwardedFor = await options.getForwardedFor?.();
      if (forwardedFor) request.headers.set('x-forwarded-for', forwardedFor);
      if (!options.timeoutMs) return request;
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(options.timeoutMs)]);
      return new Request(request, { signal });
    },
  });

  return client;
}
