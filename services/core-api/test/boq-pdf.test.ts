// A BOQ read from the buyer's PDF (docs/design/boq.md B9, §5.7, §8; TD-02 item 5), with the AI
// gateway on its mock as listing extraction's tests have it: the PDF goes as a document block; the
// answer is held to its schema and to B7's reader (`1,200` and words wait for the buyer); every row
// is a draft, unmatched and out of the cart until the buyer saves it (accepted as read, kept as a
// correction) or corrects it; a malformed answer, AI switched off, another person's file or a
// workbook make no BOQ; one BOQ per file, so a retry spends no second call; the reads a person may
// make an hour are the setting in force at each request.
import { newId } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiCalls, auditLog, commerceBoqImports, mediaObjects } from './schema';
import { configValues } from '../src/modules/settings';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
/** `commerce.boq.pdf_reads_per_hour` (B9): the reads a person may make an hour. */
const READS_PER_HOUR = 'commerce.boq.pdf_reads_per_hour';

/** A value of the register in force at once, as Ops' edit leaves it (configuration.md S3). */
async function setLimit(key: string, value: unknown) {
  h.clock.advance(1_000);
  const now = h.clock.now();
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key,
    scope: 'default',
    value,
    validFrom: now,
    status: 'active',
    approval: 'one',
    createdBy: 'system',
    createdAt: now,
    activatedBy: 'system',
    activatedAt: now,
  });
  await h.deps.settings.reload();
}

beforeEach(async () => {
  await h.reset();
  m.reset();
  // The rate limit's window outlives h.reset(): every test here reads as one person, so the
  // limit is raised for them; its own test, last in the file, sets it low.
  await setLimit(READS_PER_HOUR, 1_000);
});

const BUYER = 'household-owner';
const buyer = () => h.client(BUYER);
const admin = () => h.client('staff-admin');
const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n');
const DAY_MS = 86_400_000;

type Row = {
  rowNo: number;
  item: string;
  quantity: string | null;
  unit: string | null;
  room: string | null;
  review: string[];
  source: {
    sheet: string | null;
    line: number | null;
    page: number | null;
    cells: Record<string, string | null>;
    confidenceBps: number | null;
  } | null;
  match: { status: string; variantId: string | null; source: string | null };
  corrections: { before: object; after: object }[];
};
type Boq = { id: string; source: string; sourceMediaId: string | null; rows: Row[] };
type Answer =
  | { draft: Boq; meta: { aiGenerated: true; purpose: string; callId: string } }
  | { draft: null; reason: string };

/** A file of the buyer's as Media keeps it once its upload completes (B6). */
async function upload(token: string, type = 'application/pdf', bytes: Uint8Array = PDF) {
  const signed = await h.client(token).POST('/v1/media/uploads', {
    body: { purpose: 'boq_source', contentType: type, sizeBytes: bytes.byteLength },
  });
  expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
  const id = signed.data!.id;
  const [row] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
  h.mediaStore.upload(row!.storageKey, bytes, type);
  const done = await h.client(token).POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return id;
}

const read = (sourceMediaId: string, name = 'Flat 402 from the PDF') =>
  buyer().POST('/v1/boqs/from-pdf', { body: { name, sourceMediaId } });

async function readOk(sourceMediaId: string): Promise<Boq> {
  const res = await read(sourceMediaId);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  const answer = res.data as Answer;
  if (answer.draft === null) throw new Error(`no draft: ${answer.reason}`);
  return answer.draft;
}

const codeOf = (res: { response: Response; error?: unknown }) => [
  res.response.status,
  (res.error as { error?: { code?: string } } | undefined)?.error?.code,
];

const count = async (table: PgTable) =>
  (await h.service.db.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;

const correct = (id: string, rowNo: number, body: Record<string, unknown>) =>
  buyer().POST('/v1/boqs/{id}/rows/{rowNo}/corrections', {
    params: { path: { id, rowNo } },
    body: body as never,
  });

/** "Accept as read": the row's values sent back unchanged (B9: a save, even unchanged). */
const accept = (id: string, row: Row) =>
  correct(id, row.rowNo, {
    item: row.item,
    quantity: row.quantity,
    unit: row.unit,
    room: row.room,
  });

/** One row as the model might answer it. */
const aiRow = (over: Record<string, unknown> = {}) => ({
  page: 1,
  item: 'Grey floor tile TILE-600-GRY',
  size: '600x600 mm',
  quantity: '12',
  unit: 'boxes',
  room: 'Bathroom',
  confidence: 90,
  ...over,
});

describe('a BOQ read from the buyer’s PDF (B9)', () => {
  it('sends the PDF as a document and keeps each row as a draft with its page and confidence', async () => {
    const pdf = await upload(BUYER);
    const res = await read(pdf);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toMatchObject({
      meta: { aiGenerated: true, purpose: 'boq_pdf_extract', model: 'mock-claude' },
    });
    const boq = (res.data as Extract<Answer, { meta: unknown }>).draft;
    expect(boq).toMatchObject({ source: 'upload', sourceMediaId: pdf });
    // The model reads the PDF itself: the only part sent, as a document block.
    expect(h.ai.requests.at(-1)!.parts).toEqual([
      {
        kind: 'document',
        label: 'boq',
        document: { mediaType: 'application/pdf', base64: Buffer.from(PDF).toString('base64') },
      },
    ]);
    // The mock's rows: `1,200` reads two ways and waits for the buyer; none is matched yet.
    expect(boq.rows.map((r) => [r.rowNo, r.item, r.quantity, r.review, r.match.status])).toEqual([
      [1, 'Vitrified floor tile, glossy', null, ['ambiguous_decimal', 'pdf_draft'], 'unmatched'],
      [2, 'Wall putty', '4', ['pdf_draft'], 'unmatched'],
      [3, 'Health faucet', '2', ['pdf_draft'], 'unmatched'],
    ]);
    expect(boq.rows.map((r) => r.source)).toEqual([
      expect.objectContaining({ sheet: null, line: null, page: 1, confidenceBps: 9200 }),
      expect.objectContaining({ page: 1, confidenceBps: 8800 }),
      expect.objectContaining({ page: 2, confidenceBps: 6100 }),
    ]);
    expect(boq.rows[0]!.source!.cells).toMatchObject({ quantity: '1,200', unit: 'sqft' });
    // B6: the PDF is kept with its BOQ for the retention in force.
    const [kept] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, pdf));
    expect(kept?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + 365 * DAY_MS);
    // The import's audit names the call its rows came from.
    const [made] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.boq.made'));
    expect(made?.after).toMatchObject({ pdf: { promptVersion: '2026-11-07.1' } });
  });

  it('holds every draft out of matching and the cart until the buyer accepts or corrects it', async () => {
    const set = await m.market();
    h.ai.answer({
      rows: [aiRow(), aiRow({ page: 2, quantity: '1,200', item: 'Kitchen chimney', size: null })],
    });
    const boq = await readOk(await upload(BUYER));
    const toCart = () =>
      buyer().POST('/v1/boqs/{id}/cart', {
        params: { path: { id: boq.id } },
        body: { city: 'Bengaluru' },
      });
    // Nothing the AI read is matched before the buyer looks, and the assist leaves drafts alone.
    expect(boq.rows.map((r) => r.match.status)).toEqual(['unmatched', 'unmatched']);
    expect(codeOf(await toCart())).toEqual([409, 'NOTHING_TO_CART']);
    const assist = await buyer().POST('/v1/boqs/{id}/assist', {
      params: { path: { id: boq.id } },
    });
    expect(codeOf(assist)).toEqual([409, 'NOTHING_TO_ASSIST']);
    // Accepted as read: kept as a correction that changed nothing, then matched (by its SKU).
    const accepted = await accept(boq.id, boq.rows[0]!);
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const first = accepted.data!.rows[0]!;
    expect(first).toMatchObject({
      review: [],
      match: { status: 'matched', variantId: set.tiles, source: 'sku' },
      corrections: [{ before: {}, after: {} }],
    });
    // The quantity that reads two ways is the buyer's to give: saving it clears both flags.
    const fixed = await correct(boq.id, 2, { quantity: '1200' });
    expect(fixed.data!.rows[1]).toMatchObject({ quantity: '1200', review: [] });
    const carted = await toCart();
    expect(carted.response.status, JSON.stringify(carted.error)).toBe(200);
    expect(carted.data!.added).toEqual([{ rowNo: 1, variantId: set.tiles, quantity: 12 }]);
  });

  it('reads B7’s rules into the answer: a quantity in words waits as a line to finish', async () => {
    h.ai.answer({
      rows: [
        aiRow({ quantity: 'LS', item: 'Labour for tiling' }),
        aiRow({ quantity: null, item: 'Skirting' }),
        aiRow({ quantity: '1.200' }),
        // Another line: the same item, size, unit and room as row 3 would be a `duplicate` (B7).
        aiRow({ quantity: '12,00,000', item: 'Wall putty', size: '20 kg', unit: 'bags' }),
      ],
    });
    const boq = await readOk(await upload(BUYER));
    expect(boq.rows.map((r) => [r.quantity, r.review])).toEqual([
      [null, ['heading', 'pdf_draft']],
      [null, ['heading', 'pdf_draft']],
      [null, ['ambiguous_decimal', 'pdf_draft']],
      ['1200000', ['pdf_draft']],
    ]);
  });

  it('refuses a malformed answer, or one outside its schema, and makes no BOQ', async () => {
    const pdf = await upload(BUYER);
    h.ai.inject('invalid');
    expect((await read(pdf)).data).toEqual({ draft: null, reason: 'invalid_output' });
    for (const bad of [
      { rows: [aiRow({ confidence: 150 })] },
      { rows: [aiRow({ page: 0 })] },
      { rows: [aiRow({ item: '' })] },
      { rows: [aiRow({ quantity: 12 })] },
      { rows: [aiRow({ item: '   ' })] },
    ]) {
      h.ai.answer(bad);
      expect((await read(pdf)).data, JSON.stringify(bad)).toEqual({
        draft: null,
        reason: 'invalid_output',
      });
    }
    expect(await count(commerceBoqImports)).toBe(0);
    // A PDF with no rows makes no BOQ either; the buyer types them in.
    h.ai.answer({ rows: [] });
    expect(codeOf(await read(pdf))).toEqual([422, 'BOQ_PDF_EMPTY']);
    expect(await count(commerceBoqImports)).toBe(0);
  });

  it('answers a switched-off purpose before reading the file, and makes nothing', async () => {
    const pdf = await upload(BUYER);
    const off = await admin().PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'boq_pdf_extract' } },
      body: { enabled: false, dailyQuota: 10 },
    });
    expect(off.response.status, JSON.stringify(off.error)).toBe(200);
    const reads = vi.spyOn(h.mediaStore, 'get');
    try {
      expect((await read(pdf)).data).toEqual({ draft: null, reason: 'disabled' });
      expect(reads).not.toHaveBeenCalled();
      expect(h.ai.requests).toHaveLength(0);
      expect(await count(commerceBoqImports)).toBe(0);
    } finally {
      reads.mockRestore();
    }
  });

  it('refuses another person’s file, a workbook, and a file kept by another BOQ', async () => {
    const theirs = await upload('org-owner');
    expect(codeOf(await read(theirs))).toEqual([422, 'BOQ_SOURCE_INVALID']);
    const sheet = new TextEncoder().encode('item,quantity\nTile,4\n');
    const csv = await upload(BUYER, 'text/csv', sheet);
    expect(codeOf(await read(csv))).toEqual([422, 'BOQ_SOURCE_INVALID']);
    expect(h.ai.requests).toHaveLength(0);
    // One BOQ per file: a retry after the BOQ was made spends no second call.
    const pdf = await upload(BUYER);
    await readOk(pdf);
    const calls = await count(aiCalls);
    expect(codeOf(await read(pdf))).toEqual([409, 'BOQ_SOURCE_TAKEN']);
    expect(await count(aiCalls)).toBe(calls);
    expect(await count(commerceBoqImports)).toBe(1);
  });
});

// Last in the file: the limit's window outlives h.reset(), so no read may follow it.
describe('the PDF reads’ rate limit (B9)', () => {
  const readAs = (token: string, sourceMediaId: string) =>
    h.client(token).POST('/v1/boqs/from-pdf', { body: { name: 'From the PDF', sourceMediaId } });

  it('takes the limit in force at each request, and counts each person apart', async () => {
    await setLimit(READS_PER_HOUR, 1);
    // A person with no reads yet this hour: the first is taken, the second refused.
    const theirs = await upload('org-owner');
    expect((await readAs('org-owner', theirs)).response.status).toBe(200);
    expect(codeOf(await readAs('org-owner', theirs))).toEqual([429, 'RATE_LIMITED']);
    // The buyer, who read PDFs earlier in this file within the hour, is refused at one an hour.
    const mine = await upload(BUYER);
    await readAs(BUYER, mine);
    expect(codeOf(await readAs(BUYER, mine))).toEqual([429, 'RATE_LIMITED']);
    // Raised again, the buyer reads at once: the setting is read per request, not at start.
    await setLimit(READS_PER_HOUR, 1_000);
    expect((await readAs(BUYER, await upload(BUYER))).response.status).toBe(200);
  });
});
