/** The slice of a Fastify instance this helper needs; keeps fastify out of this package. */
export interface Injectable {
  inject(options: {
    method: string;
    url: string;
    headers: Record<string, string>;
    payload?: string;
  }): Promise<{
    statusCode: number;
    headers: Record<string, string | string[] | number | undefined>;
    payload: string;
  }>;
}

/**
 * A `fetch` that dispatches into a Fastify app in-process. Pass it to a generated client so
 * contract tests exercise real routes, validation and serialisation without opening a port.
 */
export function injectFetch(app: Injectable): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    const body = request.body === null ? undefined : await request.text();
    const result = await app.inject({
      method: request.method,
      url: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(request.headers.entries()),
      ...(body === undefined ? {} : { payload: body }),
    });

    const headers = new Headers();
    for (const [name, value] of Object.entries(result.headers)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) headers.append(name, String(item));
    }
    const hasBody = result.statusCode !== 204 && result.statusCode !== 304;
    return new Response(hasBody ? result.payload : null, { status: result.statusCode, headers });
  };
}
