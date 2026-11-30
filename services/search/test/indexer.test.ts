// The indexer and the rebuild against OpenSearch (docs/design/search.md §5, §8): only findable
// products are found (S1), older or repeated events change nothing (S2), and a rebuild from zero
// equals the incremental index, even when the catalogue changes while it runs (S3).
import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryChanged,
  facet,
  fakeCatalogue,
  productChanged,
  startSearch,
  type FakeCatalogue,
  type TestSearch,
} from './harness';

const open: TestSearch[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

async function setUp(catalogue: FakeCatalogue = fakeCatalogue()) {
  const s = await startSearch({ catalogue });
  open.push(s);
  return s;
}

const found = async (s: TestSearch, q: string, category?: string) => {
  await s.refresh();
  const res = await s.client().GET('/v1/search/products', {
    params: { query: { q, ...(category ? { category } : {}) } },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.hits.map((hit) => hit.id);
};

/** A small catalogue: boards > plywood with two products, and laminates with one. */
function catalogue() {
  const c = fakeCatalogue();
  const boards = c.category({ slug: 'boards', name: 'Boards' });
  const plywood = c.category({
    slug: 'plywood',
    name: 'Plywood',
    parentId: boards.id,
    facets: [facet('thickness', 'number')],
  });
  const laminates = c.category({ slug: 'laminates', name: 'Laminates' });
  const century = c.product({
    title: 'Century BWP plywood',
    brand: 'Century',
    categoryId: plywood.id,
    facets: { thickness: [18] },
    skus: ['CEN-18'],
  });
  const greenply = c.product({
    title: 'Greenply MR plywood',
    brand: 'Greenply',
    categoryId: plywood.id,
    facets: { thickness: [12] },
    skus: ['GRN-12'],
  });
  const sheet = c.product({ title: 'Greenlam laminate sheet', categoryId: laminates.id });
  return { c, boards, plywood, laminates, century, greenply, sheet };
}

describe('findable products only (S1)', () => {
  it('removes a product that is archived or unpublished, and finds it again once republished', async () => {
    const { c, century } = catalogue();
    const s = await setUp(c);
    await s.indexAll();
    expect(await found(s, 'century')).toEqual([century.id]);

    await s.search.indexer.handle(productChanged(c.update(century.id, { status: 'archived' })));
    expect(await found(s, 'century')).toEqual([]);
    await s.search.indexer.handle(productChanged(c.update(century.id, { status: 'draft' })));
    expect(await found(s, 'century')).toEqual([]);
    await s.search.indexer.handle(productChanged(c.update(century.id, { status: 'active' })));
    expect(await found(s, 'century')).toEqual([century.id]);
  });

  it('follows a category event: renamed, archived under an ancestor, restored, facets changed', async () => {
    const { c, boards, plywood, century, greenply, sheet } = catalogue();
    const s = await setUp(c);
    await s.indexAll();

    c.setCategory(plywood.id, { name: 'Marine boards' });
    await s.search.indexer.handle(categoryChanged(plywood));
    expect((await found(s, 'marine boards')).sort()).toEqual([century.id, greenply.id].sort());

    // An ancestor archived: everything below it leaves search; other categories stay.
    c.setCategory(boards.id, { status: 'archived' });
    await s.search.indexer.handle(categoryChanged({ ...boards, status: 'archived' }));
    expect(await found(s, 'plywood')).toEqual([]);
    expect(await found(s, 'laminate')).toEqual([sheet.id]);
    const gone = await s.client().GET('/v1/search/products', {
      params: { query: { category: 'plywood' } },
    });
    expect(gone.response.status).toBe(404);

    c.setCategory(boards.id, { status: 'active' });
    await s.search.indexer.handle(categoryChanged(boards));
    expect((await found(s, 'plywood')).sort()).toEqual([century.id, greenply.id].sort());

    // The category's facets come from the tree, read again after the event.
    c.setCategory(plywood.id, {
      facets: [facet('thickness', 'number'), facet('grade', 'enum', { options: ['mr'] })],
    });
    await s.search.indexer.handle(categoryChanged(plywood));
    const res = await s.client().GET('/v1/search/products', {
      params: { query: { category: 'plywood' } },
    });
    expect(res.data?.facets.map((f) => f.key)).toEqual(['thickness', 'grade']);
  });

  it('keeps a product that moved to another category, in its new place', async () => {
    const { c, plywood, laminates, century, greenply } = catalogue();
    const s = await setUp(c);
    await s.indexAll();
    // Moved, and the product event not yet handled: the category event keeps it, in its new place.
    c.update(century.id, { categoryId: laminates.id });
    await s.search.indexer.handle(categoryChanged(plywood));
    expect(await found(s, 'century', 'laminates')).toEqual([century.id]);
    expect(await found(s, 'plywood', 'plywood')).toEqual([greenply.id]);
  });
});

describe('versions (S2)', () => {
  it('ignores an older or repeated event, and never lets an older document replace a newer one', async () => {
    const { c, century } = catalogue();
    const s = await setUp(c);
    const v1 = productChanged(century);
    const v2 = productChanged(c.update(century.id, { title: 'Century Club plywood' }));
    const v3 = productChanged(c.update(century.id, { title: 'Century Sainik plywood' }));

    // Delivered late and out of order: the newest first.
    expect(await s.search.indexer.handle(v3)).toBe('indexed');
    expect(await s.search.indexer.handle(v1)).toBe('stale');
    expect(await s.search.indexer.handle(v2)).toBe('stale');
    expect(await s.search.indexer.handle(v3)).toBe('stale');
    const after = await s.snapshot();
    expect(after[century.id]).toMatchObject({
      version: 3,
      source: { title: 'Century Sainik plywood' },
    });

    // A re-read that raced a newer write: the older document is refused by the index itself.
    const older = {
      ...(await c.source.byIds([century.id])).documents[0]!,
      version: 2,
      title: 'Old',
    };
    expect(await s.search.index.put([older])).toEqual({ written: 0, stale: 1 });
    expect((await s.snapshot())[century.id]).toEqual(after[century.id]);
  });

  it('keeps a removed product removed when an older document arrives after the delete', async () => {
    const { c, century } = catalogue();
    const s = await setUp(c);
    await s.indexAll();
    const active = (await c.source.byIds([century.id])).documents[0]!;
    const archived = c.update(century.id, { status: 'archived' });
    await s.search.indexer.handle(productChanged(archived));
    // The version-1 document a slow reader fetched before the archive lands now.
    expect(await s.search.index.put([active])).toEqual({ written: 0, stale: 1 });
    expect(await found(s, 'century')).toEqual([]);
  });

  it('sends unknown or malformed messages to the dead-letter path, and ignores other events', async () => {
    const s = await setUp();
    await expect(s.search.indexer.handle({ type: 'nope' })).rejects.toThrow(/UNKNOWN_EVENT_TYPE/);
    await expect(
      s.search.indexer.handle({
        ...productChanged({ id: 'x', categoryId: 'y', status: 'active', version: 1 }),
      }),
    ).rejects.toThrow(/INVALID_EVENT/);
    const other = {
      id: 'evt_01M4T0000000000000000000E1',
      type: 'identity.session.created.v1',
      occurredAt: '2026-10-13T06:00:00.000Z',
      producer: 'identity',
      data: { sessionId: 'ses_1', userId: 'usr_1', kind: 'staff' },
    };
    expect(await s.search.indexer.handle(other)).toBe('ignored');
  });
});

// A rebuild creates, fills and swaps whole indexes: over 20 seconds on a busy CI runner.
describe('the rebuild (S3)', { timeout: 90_000 }, () => {
  /** Changes that leave the incremental index in a state worth comparing. */
  async function history(s: TestSearch, parts: ReturnType<typeof catalogue>) {
    const { c, plywood, century, greenply, sheet } = parts;
    await s.indexAll();
    await s.search.indexer.handle(
      productChanged(c.update(century.id, { title: 'Century Club plywood' })),
    );
    await s.search.indexer.handle(productChanged(c.update(sheet.id, { status: 'archived' })));
    const added = c.product({
      title: 'Kitply gold plywood',
      categoryId: plywood.id,
      skus: ['KIT-1'],
    });
    await s.search.indexer.handle(productChanged(added));
    c.setCategory(plywood.id, { name: 'Plywood sheets' });
    await s.search.indexer.handle(categoryChanged(plywood));
    await s.search.indexer.handle(
      productChanged(c.update(greenply.id, { facets: { thickness: [12, 18] } })),
    );
    for (let i = 0; i < 230; i += 1) {
      const p = c.product({ title: `Board ${i}`, categoryId: plywood.id, skus: [`BRD-${i}`] });
      await s.search.indexer.handle(productChanged(p));
    }
  }

  it('gives the same documents and versions as the incremental index, swaps the alias and drops the old index', async () => {
    const parts = catalogue();
    const s = await setUp(parts.c);
    await history(s, parts);
    const incremental = await s.snapshot();
    expect(Object.keys(incremental)).toHaveLength(233);
    const before = await s.search.index.behind(s.alias);

    const res = await s.client('svc-ops-tool').POST('/internal/search/rebuild');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toEqual({
      index: `${s.alias}-2`,
      documents: 233,
      removedIndexes: before,
    });
    expect(await s.snapshot()).toEqual(incremental);
    expect(await s.search.index.behind(s.alias)).toEqual([`${s.alias}-2`]);
    expect(await s.search.index.versions()).toEqual([`${s.alias}-2`]);
    expect(await s.search.index.behind(s.search.index.nextAlias)).toEqual([]);
  });

  it('keeps what changes while it runs, through the indexer writing to the new index too', async () => {
    const parts = catalogue();
    const { c, century, greenply } = parts;
    const s = await setUp(c);
    await s.indexAll();
    let pages = 0;
    // After the rebuild has read the first page, two products change and their events arrive.
    c.beforePage(async () => {
      pages += 1;
      if (pages !== 2) return;
      await s.search.indexer.handle(
        productChanged(c.update(century.id, { title: 'Century Sainik plywood' })),
      );
      await s.search.indexer.handle(productChanged(c.update(greenply.id, { status: 'archived' })));
    });
    for (let i = 0; i < 250; i += 1)
      c.product({ title: `Panel ${i}`, categoryId: parts.laminates.id });
    // The first page (200 ids, in id order) holds the three original products.
    await s.search.rebuild();
    c.beforePage(undefined);
    const rebuilt = await s.snapshot();
    expect(rebuilt[century.id]).toMatchObject({
      version: 2,
      source: { title: 'Century Sainik plywood' },
    });
    expect(rebuilt[greenply.id]).toBeUndefined();

    // And it still equals a rebuild from zero with nothing changing.
    await s.search.rebuild();
    expect(await s.snapshot()).toEqual(rebuilt);
  });

  it('deletes a half-built index left by a failed rebuild, and runs one at a time', async () => {
    const parts = catalogue();
    const s = await setUp(parts.c);
    await s.indexAll();
    parts.c.beforePage(async () => {
      throw new Error('core-api went away');
    });
    await expect(s.search.rebuild()).rejects.toThrow(/went away/);
    // The alias stays on the old index; the half-built one still takes the indexer's writes.
    expect(await s.search.index.behind(s.alias)).toEqual([`${s.alias}-1`]);
    expect(await s.search.index.behind(s.search.index.nextAlias)).toEqual([`${s.alias}-2`]);
    expect(await found(s, 'century')).toEqual([parts.century.id]);

    // The page waits on one gate made up front: on a busy runner the rebuild may reach its first
    // page only after release() below, and a gate made inside the hook would then never open.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    parts.c.beforePage(() => gate);
    const first = s.search.rebuild();
    // Deleting the half-built index and creating the next takes OpenSearch seconds on a busy CI
    // runner, well past the poll's default second.
    await expect
      .poll(() => s.search.index.behind(s.search.index.nextAlias), { timeout: 15_000 })
      .toEqual([`${s.alias}-3`]);
    const second = await s.client('svc-ops-tool').POST('/internal/search/rebuild');
    expect(second.response.status).toBe(409);
    expect(second.error?.error.code).toBe('REBUILD_RUNNING');
    release();
    expect(await first).toEqual({
      index: `${s.alias}-3`,
      documents: 3,
      removedIndexes: [`${s.alias}-2`, `${s.alias}-1`],
    });
    expect(await s.search.index.versions()).toEqual([`${s.alias}-3`]);
  });

  it('is for service clients with search:rebuild only', async () => {
    const s = await setUp();
    expect((await s.client().POST('/internal/search/rebuild')).response.status).toBe(401);
    expect((await s.client('staff').POST('/internal/search/rebuild')).response.status).toBe(403);
    expect((await s.client('svc-other').POST('/internal/search/rebuild')).response.status).toBe(
      403,
    );
  });
});
