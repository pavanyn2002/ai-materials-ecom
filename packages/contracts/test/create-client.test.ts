import { describe, expect, it } from 'vitest';
import { createServiceClient } from '../src/clients/create-client';

/** A client whose fetch records the request it would have sent. */
function recording(options: Omit<Parameters<typeof createServiceClient>[0], 'baseUrl'>) {
  const sent: Request[] = [];
  const client = createServiceClient<Record<string, never>>({
    baseUrl: 'http://service.test',
    ...options,
    fetch: async (request: Request) => {
      sent.push(request);
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    },
  });
  return { client: client as unknown as { GET: (path: string) => Promise<unknown> }, sent };
}

describe('createServiceClient', () => {
  it('sends the token and the request id it is given', async () => {
    const { client, sent } = recording({ getToken: () => 'tok', getRequestId: () => 'req_1' });
    await client.GET('/v1/things');
    expect(sent[0]?.headers.get('authorization')).toBe('Bearer tok');
    expect(sent[0]?.headers.get('x-request-id')).toBe('req_1');
  });

  it("forwards the visitor's address for per-client limits (R1-52)", async () => {
    const { client, sent } = recording({ getForwardedFor: async () => '203.0.113.7' });
    await client.GET('/v1/things');
    expect(sent[0]?.headers.get('x-forwarded-for')).toBe('203.0.113.7');
  });

  it('sends no X-Forwarded-For when there is no visitor (a background call)', async () => {
    const { client, sent } = recording({ getForwardedFor: () => undefined });
    await client.GET('/v1/things');
    expect(sent[0]?.headers.has('x-forwarded-for')).toBe(false);
  });

  it('gives up on a service that does not answer within timeoutMs, and only then', async () => {
    const hanging = (timeoutMs?: number) =>
      createServiceClient<Record<string, never>>({
        baseUrl: 'http://service.test',
        ...(timeoutMs ? { timeoutMs } : {}),
        // Answers only when the request is aborted, as a stalled service would.
        fetch: (request: Request) =>
          new Promise<Response>((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(request.signal.reason));
            setTimeout(() => _resolve(new Response('{}')), 200);
          }),
      }) as unknown as { GET: (path: string) => Promise<unknown> };
    await expect(hanging(20).GET('/v1/things')).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(hanging().GET('/v1/things')).resolves.toBeDefined();
  });
});
