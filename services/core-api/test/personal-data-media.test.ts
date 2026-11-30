// Media's part in data rights (docs/design/data-rights.md §6, Q3): the export lists the person's
// files without keys or bytes; erasure deletes their uploads and data exports, objects first, and
// holds generated documents; nobody else's files are touched; a second erasure changes nothing.
import { HOLD_REASONS, statutoryUntil } from '@platform/contracts/data-rights';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects, mediaPersonalData } from '../src/modules/media';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const A = 'usr_01M4T0000000000000000000PA';
const B = 'usr_01M4T0000000000000000000PB';

async function file(
  id: string,
  ownerId: string,
  purpose: 'site_photo' | 'generated_pdf' | 'data_export',
) {
  const key = `private/${purpose}/2026/10/${id}`;
  const now = h.clock.now();
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose,
    ownerKind: 'user',
    ownerId,
    storageKey: key,
    contentType: purpose === 'site_photo' ? 'image/jpeg' : 'application/pdf',
    sizeBytes: 3,
    status: 'ready',
    variants: purpose === 'site_photo' ? { thumb: `${key}.thumb.webp` } : null,
    createdBy: ownerId,
    createdAt: now,
    updatedAt: now,
  });
  h.mediaStore.upload(key, new Uint8Array([1, 2, 3]), 'image/jpeg');
  if (purpose === 'site_photo') {
    h.mediaStore.upload(`${key}.thumb.webp`, new Uint8Array([1]), 'image/webp');
  }
  return key;
}

describe('media’s personal data', () => {
  it('lists the person’s files, deletes their uploads and holds their documents', async () => {
    const photoA = await file('med_01M4T0000000000000000000A1', A, 'site_photo');
    const exportA = await file('med_01M4T0000000000000000000A2', A, 'data_export');
    const pdfA = await file('med_01M4T0000000000000000000A3', A, 'generated_pdf');
    const photoB = await file('med_01M4T0000000000000000000B1', B, 'site_photo');
    const part = mediaPersonalData({ db: h.service.db, clock: h.clock, store: h.mediaStore });

    const exported = await part.export(A);
    expect(exported.files?.map((f) => f.id).sort()).toEqual([
      'med_01M4T0000000000000000000A1',
      'med_01M4T0000000000000000000A2',
      'med_01M4T0000000000000000000A3',
    ]);
    expect(JSON.stringify(exported)).not.toContain('private/');
    expect(JSON.stringify(exported)).not.toContain('B1');
    expect(await part.blockers(A)).toEqual([]);

    const erased = await part.erase(A, { requestId: 'dsr_1', at: h.clock.now() });
    expect(erased).toEqual({
      deleted: { files: 2 },
      detached: {},
      held: [
        {
          dataClass: 'generated documents',
          count: 1,
          reason: HOLD_REASONS.tax,
          until: statutoryUntil(h.clock.now()).toISOString(),
        },
      ],
    });
    const keys = [...h.mediaStore.objects.keys()];
    expect(keys).not.toContain(photoA);
    expect(keys).not.toContain(`${photoA}.thumb.webp`);
    expect(keys).not.toContain(exportA);
    expect(keys).toEqual(expect.arrayContaining([pdfA, photoB, `${photoB}.thumb.webp`]));
    const [rowB] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, 'med_01M4T0000000000000000000B1'));
    expect(rowB?.status).toBe('ready');

    const again = await part.erase(A, { requestId: 'dsr_1', at: h.clock.now() });
    expect(again.deleted).toEqual({ files: 0 });
    expect(again.held).toEqual(erased.held);
  });
});
