// How a webhook leaves core-api (docs/design/seller-api.md W1, §5.3), against a receiver on this
// machine: reached only as a development host, connected to the address checked (not looked up
// again), the answer read up to 1 KB, no redirect followed, and a deadline.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinnedTransport, WebhookSendError } from '../src/modules/sellerapi';

let server: Server;
let port: number;
const received: { path: string; headers: Record<string, unknown>; body: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      received.push({ path: req.url ?? '', headers: req.headers, body });
      if (req.url === '/slow') return; // never answers
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
        return;
      }
      if (req.url === '/big') {
        res.writeHead(200).end('x'.repeat(10_000));
        return;
      }
      res.writeHead(202, { 'content-type': 'text/plain' }).end('accepted');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const request = (path: string, extra: { insecure?: boolean; timeoutMs?: number } = {}) => ({
  url: `http://localhost:${port}${path}`,
  headers: { 'content-type': 'application/json', 'webhook-id': 'evt_1' },
  body: '{"id":"evt_1"}',
  timeoutMs: extra.timeoutMs ?? 5_000,
  insecure: extra.insecure ?? true,
});

describe('the pinned transport', () => {
  it('posts the body and headers to the checked address and reads the answer', async () => {
    const looked: string[] = [];
    const send = pinnedTransport({
      resolve: async (host) => {
        looked.push(host);
        return [{ address: '127.0.0.1', family: 4 }];
      },
    });
    const answer = await send(request('/hook'));
    expect(answer).toEqual({ statusCode: 202, snippet: 'accepted' });
    expect(looked).toEqual(['localhost']);
    const last = received.at(-1)!;
    expect(last).toMatchObject({ path: '/hook', body: '{"id":"evt_1"}' });
    expect(last.headers['webhook-id']).toBe('evt_1');
    expect(last.headers['content-length']).toBe('14');
  });

  it('does not follow a redirect, and keeps at most 500 characters of the answer', async () => {
    const send = pinnedTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    expect((await send(request('/redirect'))).statusCode).toBe(302);
    const big = await send(request('/big'));
    expect(big.statusCode).toBe(200);
    expect(big.snippet).toHaveLength(500);
  });

  it('refuses plain HTTP and local addresses outside development hosts', async () => {
    const send = pinnedTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    await expect(send(request('/hook', { insecure: false }))).rejects.toEqual(
      new WebhookSendError('invalid_url'),
    );
    await expect(
      send({ ...request('/hook', { insecure: false }), url: `https://localhost:${port}/hook` }),
    ).rejects.toEqual(new WebhookSendError('refused_address'));
    await expect(send({ ...request('/hook'), url: 'not a url' })).rejects.toEqual(
      new WebhookSendError('invalid_url'),
    );
  });

  it('counts a slow name lookup against the deadline', async () => {
    const slow = pinnedTransport({
      resolve: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve([{ address: '127.0.0.1', family: 4 }]), 2_000),
        ),
    });
    const started = Date.now();
    await expect(slow(request('/hook', { timeoutMs: 200 }))).rejects.toEqual(
      new WebhookSendError('timeout'),
    );
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('gives up at its deadline, and names a refused connection', async () => {
    const send = pinnedTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    await expect(send(request('/slow', { timeoutMs: 300 }))).rejects.toEqual(
      new WebhookSendError('timeout'),
    );
    const closed = pinnedTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    await expect(closed({ ...request('/hook'), url: 'http://localhost:1/hook' })).rejects.toEqual(
      new WebhookSendError('connection_failed'),
    );
  });
});
