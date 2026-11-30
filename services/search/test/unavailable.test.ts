// When things are down (docs/design/search.md §7): 503 SEARCH_UNAVAILABLE while OpenSearch is
// unreachable or failing, the indexer leaving messages on the queue, the category tree kept
// through a core-api outage; and the pieces that need no cluster: the request signer seam, the
// core-api adapter and the configuration.
import { DeleteMessageCommand, ReceiveMessageCommand, type SQSClient } from '@aws-sdk/client-sqs';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { AppError, DEFAULT_EDITION } from '@platform/kernel';
import { fakeClock } from '@platform/testing';
import { describe, expect, it, vi } from 'vitest';
import { categoryCache, TREE_RETRY_MS, TREE_TTL_MS } from '../src/categories';
import { loadConfig } from '../src/config';
import { openSearchReady, startIndexing } from '../src/consumer';
import { coreApiSource, type CatalogueCategory } from '../src/documents';
import { createOpenSearch, OpenSearchError } from '../src/opensearch';
import { fakeCatalogue, productChanged, startSearch } from './harness';

/** Nothing listens here, so every call is refused at once. */
const DOWN = createOpenSearch({ url: 'http://127.0.0.1:9', timeoutMs: 2_000 });

describe('OpenSearch down', () => {
  it('answers 503 SEARCH_UNAVAILABLE to searches and rebuilds, and the service still starts', async () => {
    const s = await startSearch({ opensearch: DOWN, ensure: false });
    const health = await s.client().GET('/v1/health');
    expect(health.response.status).toBe(200);
    const res = await s.client().GET('/v1/search/products', { params: { query: { q: 'ply' } } });
    expect(res.response.status).toBe(503);
    expect(res.error?.error).toMatchObject({ code: 'SEARCH_UNAVAILABLE' });
    const rebuild = await s.client('svc-ops-tool').POST('/internal/search/rebuild');
    expect(rebuild.response.status).toBe(503);
    await s.close();
  });

  it('fails the event so the message stays on the queue to retry', async () => {
    const c = fakeCatalogue();
    const cat = c.category({ slug: 'boards', name: 'Boards' });
    const p = c.product({ title: 'Plywood', categoryId: cat.id });
    const s = await startSearch({ catalogue: c, opensearch: DOWN, ensure: false });
    await expect(s.search.indexer.handle(productChanged(p))).rejects.toMatchObject({
      code: 'SEARCH_UNAVAILABLE',
    });
    await s.close();
  });

  it('maps overload and server errors to 503, other refusals to OpenSearchError', async () => {
    const answer = (status: number, body: unknown) =>
      createOpenSearch({
        url: 'http://opensearch.test/',
        fetch: async () => new Response(JSON.stringify(body), { status }),
      });
    for (const status of [429, 500, 502, 503, 504]) {
      await expect(answer(status, {}).call('GET', '/')).rejects.toMatchObject({
        code: 'SEARCH_UNAVAILABLE',
        status: 503,
      });
    }
    const refused = answer(400, { error: { type: 'parsing_exception', reason: 'bad' } });
    const error = await refused.call('POST', '/x/_search', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OpenSearchError);
    expect(error).toMatchObject({ status: 400, type: 'parsing_exception' });
    const proxyPage = createOpenSearch({
      url: 'http://opensearch.test',
      fetch: async () => new Response('<html>no</html>', { status: 403 }),
    });
    await expect(proxyPage.call('GET', '/')).rejects.toMatchObject({
      status: 403,
      type: 'unknown',
    });
    expect(
      (await answer(404, { found: false }).call('GET', '/a/_doc/1', undefined, { allow: [404] }))
        .body,
    ).toEqual({ found: false });
  });

  it('sends every request through the signer, so SigV4 can be added for the AWS domain', async () => {
    const seen: { url: string; headers: Record<string, string>; body: string | undefined }[] = [];
    const opensearch = createOpenSearch({
      url: 'https://search.example.ap-south-1.es.amazonaws.com',
      sign: async (request) => ({
        ...request,
        headers: { ...request.headers, authorization: 'AWS4-HMAC-SHA256 test' },
      }),
      fetch: async (url, init) => {
        seen.push({
          url: String(url),
          headers: init?.headers as Record<string, string>,
          body: init?.body as string | undefined,
        });
        return new Response('{"ok":true}', { status: 200 });
      },
    });
    await opensearch.call('POST', '/_bulk', [{ index: { _index: 'a' } }, { id: 1 }], {
      ndjson: true,
    });
    expect(seen).toEqual([
      {
        url: 'https://search.example.ap-south-1.es.amazonaws.com/_bulk',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-ndjson',
          authorization: 'AWS4-HMAC-SHA256 test',
        },
        body: '{"index":{"_index":"a"}}\n{"id":1}\n',
      },
    ]);
  });
});

describe('the indexer loop', () => {
  function fakeSqs(bodies: unknown[]) {
    const deleted: string[] = [];
    let receives = 0;
    const client = {
      async send(command: unknown) {
        if (command instanceof ReceiveMessageCommand) {
          receives += 1;
          const batch = bodies.splice(0).map((body, i) => ({
            MessageId: `m${i}`,
            ReceiptHandle: `r${i}`,
            Body: JSON.stringify(body),
          }));
          if (batch.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
          return { Messages: batch };
        }
        if (command instanceof DeleteMessageCommand)
          deleted.push(String(command.input.ReceiptHandle));
        return {};
      },
    };
    return { client: client as unknown as SQSClient, deleted, receives: () => receives };
  }

  it('receives nothing while OpenSearch is down, then handles and deletes messages', async () => {
    const sqs = fakeSqs([{ n: 1 }, { n: 2 }]);
    let up = false;
    const handled: unknown[] = [];
    const loop = startIndexing({
      client: sqs.client,
      queueUrl: 'http://sqs.test/000000000000/search-events',
      ready: async () => up,
      handle: async (body) => void handled.push(body),
      onError: () => undefined,
      retryMs: 10,
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sqs.receives()).toBe(0);
    up = true;
    await expect.poll(() => handled).toEqual([{ n: 1 }, { n: 2 }]);
    expect(sqs.deleted).toEqual(['r0', 'r1']);
    await loop.stop();
  });

  it('leaves a message that fails on the queue, and reports it', async () => {
    const sqs = fakeSqs([{ n: 1 }]);
    const errors: unknown[] = [];
    const loop = startIndexing({
      client: sqs.client,
      queueUrl: 'http://sqs.test/000000000000/search-events',
      ready: async () => true,
      handle: async () => {
        throw new AppError('SEARCH_UNAVAILABLE', 503, 'down');
      },
      onError: (error) => errors.push(error),
      retryMs: 10,
    });
    await expect.poll(() => errors.length).toBe(1);
    expect(sqs.deleted).toEqual([]);
    await loop.stop();
  });

  it('without a queue, waits for OpenSearch once so the index gets created, then stops', async () => {
    let calls = 0;
    const loop = startIndexing({
      client: fakeSqs([]).client,
      queueUrl: undefined,
      ready: async () => (calls += 1) >= 3,
      handle: async () => undefined,
      onError: () => undefined,
      retryMs: 5,
    });
    await expect.poll(() => calls).toBe(3);
    await loop.stop();
    expect(calls).toBe(3);
  });

  it('creates the index on first contact and logs only changes between up and down', async () => {
    let fail = true;
    const ensure = vi.fn(async () => {
      if (fail) throw new Error('ECONNREFUSED');
    });
    const logger = { info: vi.fn(), warn: vi.fn() };
    const ready = openSearchReady({ ensure }, logger as never);
    expect(await ready()).toBe(false);
    expect(await ready()).toBe(false);
    fail = false;
    expect(await ready()).toBe(true);
    expect(await ready()).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(ensure).toHaveBeenCalledTimes(4);
  });
});

const tree: CatalogueCategory[] = [
  { id: 'cat_1', parentId: null, slug: 'boards', name: 'Boards', position: 0, facets: [] },
];

describe('the category tree', () => {
  it('is read once a minute, again after a category event, and kept when core-api fails', async () => {
    const clock = fakeClock(new Date('2026-10-17T06:00:00.000Z'));
    let down = false;
    const load = vi.fn(async () => {
      if (down) throw new Error('core-api down');
      return tree;
    });
    const cache = categoryCache({ source: { tree: load }, clock });
    expect((await cache.bySlug('boards'))?.id).toBe('cat_1');
    await cache.bySlug('boards');
    expect(load).toHaveBeenCalledTimes(1);
    clock.advance(TREE_TTL_MS);
    await cache.bySlug('boards');
    expect(load).toHaveBeenCalledTimes(2);
    cache.invalidate();
    down = true;
    expect((await cache.bySlug('boards'))?.id).toBe('cat_1');
    expect(load).toHaveBeenCalledTimes(3);
    // A failed refresh waits a little before asking again.
    await cache.bySlug('boards');
    expect(load).toHaveBeenCalledTimes(3);
    clock.advance(TREE_RETRY_MS);
    await cache.bySlug('nope');
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('answers 503 for a category search when no tree could ever be read', async () => {
    const c = fakeCatalogue();
    c.source.tree = async () => {
      throw new Error('core-api down');
    };
    const s = await startSearch({ catalogue: c });
    const res = await s.client().GET('/v1/search/products', {
      params: { query: { category: 'boards' } },
    });
    expect(res.response.status).toBe(503);
    expect(res.error?.error.code).toBe('SEARCH_UNAVAILABLE');
    await s.close();
  });
});

describe('core-api as the catalogue', () => {
  it('reads the export by ids and by page, and the public tree, through the generated client', async () => {
    const requests: string[] = [];
    const page = { documents: [], gone: [{ id: 'prd_1', version: 3 }], next: null };
    const client = createCoreApiClient({
      baseUrl: 'http://core-api.test',
      getToken: () => 'service-token',
      fetch: async (request: Request) => {
        requests.push(`${request.headers.get('authorization')} ${request.url}`);
        const url = new URL(request.url);
        if (url.pathname === '/v1/catalogue/categories') return Response.json({ categories: tree });
        if (url.searchParams.get('ids') === 'prd_broken')
          return Response.json({ error: { code: 'INTERNAL' } }, { status: 500 });
        return Response.json(page);
      },
    });
    const source = coreApiSource(client);
    expect(await source.byIds(['prd_1', 'prd_2'])).toEqual(page);
    expect(await source.page({ after: 'prd_1', limit: 10, categoryId: 'cat_1' })).toEqual(page);
    expect(await source.tree()).toEqual(tree);
    await expect(source.byIds(['prd_broken'])).rejects.toThrow(/HTTP 500/);
    expect(requests.slice(0, 3)).toEqual([
      'Bearer service-token http://core-api.test/internal/catalogue/search-documents?ids=prd_1%2Cprd_2',
      'Bearer service-token http://core-api.test/internal/catalogue/search-documents?after=prd_1&limit=10&categoryId=cat_1',
      'Bearer service-token http://core-api.test/v1/catalogue/categories',
    ]);
  });
});

describe('Commerce’s offer facts', () => {
  const fact = {
    productId: 'prd_1',
    offered: true,
    pricePaise: '125000',
    inStock: true,
    dispatchDays: 3,
    at: '2026-10-18T06:00:00.000Z',
  };
  const commerce = (answer: (url: URL) => Response) => {
    const requests: string[] = [];
    const client = createCoreApiClient({
      baseUrl: 'http://core-api.test',
      getToken: () => 'service-token',
      fetch: async (request: Request) => {
        requests.push(`${request.headers.get('authorization')} ${request.url}`);
        return answer(new URL(request.url));
      },
    });
    return { source: coreApiSource(client), requests };
  };

  it('reads them with the service token, by product ids', async () => {
    const { source, requests } = commerce(() =>
      Response.json({
        facts: [
          fact,
          {
            productId: 'prd_2',
            offered: false,
            pricePaise: null,
            inStock: false,
            dispatchDays: null,
            at: '2026-10-18T06:00:00.000+05:30',
          },
        ],
      }),
    );
    const facts = await source.offerFacts(['prd_1', 'prd_2']);
    expect(facts.map((f) => f.productId)).toEqual(['prd_1', 'prd_2']);
    expect(requests).toEqual([
      'Bearer service-token http://core-api.test/internal/commerce/offer-facts?productIds=prd_1%2Cprd_2',
    ]);
  });

  it('refuses an answer that is not facts, and an error', async () => {
    const odd = commerce(() => Response.json({ facts: [{ ...fact, pricePaise: '12.50' }] })).source;
    await expect(odd.offerFacts(['prd_1'])).rejects.toThrow(/offer facts/);
    const down = commerce(() => Response.json({ error: { code: 'INTERNAL' } }, { status: 500 }));
    await expect(down.source.offerFacts(['prd_1'])).rejects.toThrow(/HTTP 500/);
  });
});

describe('configuration', () => {
  const env = {
    IDENTITY_URL: 'http://localhost:4001',
    SEARCH_CLIENT_ID: 'svc_search',
    SEARCH_CLIENT_SECRET: 'x'.repeat(32),
    CORE_API_URL: 'http://localhost:4002',
    OPENSEARCH_URL: 'http://localhost:9200',
  };

  it('defaults the port, the alias and no queue; needs HTTPS to OpenSearch in production', () => {
    const config = loadConfig(env);
    expect(config).toMatchObject({
      PORT: 4006,
      SEARCH_INDEX_ALIAS: 'products',
      // editions.md E1: read like every service's; Search itself runs only with Materials.
      PLATFORM_EDITION: DEFAULT_EDITION,
    });
    expect(() => loadConfig({ ...env, PLATFORM_EDITION: 'materials-only' })).toThrow(
      /PLATFORM_EDITION/,
    );
    expect(config.SEARCH_EVENTS_QUEUE_URL).toBeUndefined();
    expect(() => loadConfig({ ...env, NODE_ENV: 'production' })).toThrow(/OPENSEARCH_URL/);
    expect(
      loadConfig({
        ...env,
        NODE_ENV: 'production',
        OPENSEARCH_URL: 'https://search.example.ap-south-1.es.amazonaws.com',
      }).NODE_ENV,
    ).toBe('production');
    expect(() => loadConfig({ ...env, SEARCH_INDEX_ALIAS: 'Products!' })).toThrow(
      /SEARCH_INDEX_ALIAS/,
    );
    expect(() => loadConfig({})).toThrow(/Invalid search configuration/);
  });
});
