// Surface finding on room photos (docs/design/own-photo-visualiser.md §5, §8): the mock answers the
// same floor and wall for the same photo size, the job reads only a room photo's medium variant and
// records what it found for the room, and other events are left to the media job.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import type { JobStore } from '../src/media';
import {
  handleSegmentationMessage,
  MAX_FOUND,
  mockSegmenter,
  noSegmenter,
  segmenterFor,
  type FoundSurface,
} from '../src/segmentation';

const ROOM = 'orm_01M4T000000000000000000RM1';
const MEDIA = 'med_01M4T000000000000000000RM1';
const KEY = `private/room_photo/2026/10/${MEDIA}.medium.webp`;

const envelope = (data: Record<string, unknown>, type = 'media.segmentation.requested.v1') => ({
  id: 'evt_01M4T0000000000000000000EV',
  type,
  occurredAt: '2026-10-25T06:00:00.000Z',
  producer: 'core-api',
  data,
});

async function webp(width: number, height: number): Promise<Uint8Array> {
  const out = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 190, b: 170 } },
  })
    .webp()
    .toBuffer();
  return new Uint8Array(out);
}

function store(objects: Map<string, Uint8Array>): JobStore & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async get(key) {
      reads.push(key);
      const body = objects.get(key);
      if (!body) throw new Error(`no object ${key}`);
      return body;
    },
    put: async () => undefined,
    exists: async (key) => objects.has(key),
  };
}

/** Convex and clockwise on screen, as core-api keeps a found surface (rooms R4). */
const clockwise = (corners: number[][]) =>
  corners.every((p, i) => {
    const q = corners[(i + 1) % 4]!;
    const r = corners[(i + 2) % 4]!;
    return (q[0]! - p[0]!) * (r[1]! - q[1]!) - (q[1]! - p[1]!) * (r[0]! - q[0]!) > 0;
  });

describe('the mock segmenter', () => {
  it('finds a floor and a wall, deterministic for the photo size, inside and clockwise', async () => {
    const segmenter = mockSegmenter();
    const image = { bytes: new Uint8Array(), width: 1280, height: 960 };
    const first = await segmenter.segment(image);
    expect(await segmenter.segment(image)).toEqual(first);
    expect(first.map((f) => f.kind)).toEqual(['floor', 'wall']);
    for (const surface of first) {
      expect(surface.corners).toHaveLength(4);
      expect(surface.corners.flat().every((v) => v >= 0 && v <= 1)).toBe(true);
      expect(clockwise(surface.corners)).toBe(true);
    }
    // The wall stands on the floor's far edge.
    expect(first[1]!.corners[3]).toEqual(first[0]!.corners[0]);
    expect(first[1]!.corners[2]).toEqual(first[0]!.corners[1]);
    // A portrait photo puts the far edge lower.
    const portrait = await segmenter.segment({ ...image, width: 960, height: 1280 });
    expect(portrait[0]!.corners[0]![1]).toBeGreaterThan(first[0]!.corners[0]![1]!);
    expect(await segmenter.segment({ ...image, width: 0 })).toEqual([]);
  });

  it('answers nothing when off, and is chosen by config (never the mock in production)', async () => {
    expect(await noSegmenter().segment({ bytes: new Uint8Array(), width: 10, height: 10 })).toEqual(
      [],
    );
    expect(segmenterFor('mock').name).toBe('mock');
    expect(segmenterFor('off').name).toBe('off');
    const base = {
      IDENTITY_URL: 'http://identity.test',
      WORKERS_CLIENT_ID: 'workers',
      WORKERS_CLIENT_SECRET: 'x'.repeat(24),
    };
    expect(loadConfig(base).SEGMENTATION_PROVIDER).toBe('off');
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        ANALYTICS_SINK: 'firehose',
        FIREHOSE_STREAM: 'events',
        SEGMENTATION_PROVIDER: 'mock',
      }),
    ).toThrow(/SEGMENTATION_PROVIDER/);
  });
});

describe('the segmentation job', () => {
  it('runs the provider on the medium variant and records what it found for the room', async () => {
    const objects = new Map([[KEY, await webp(640, 480)]]);
    const jobStore = store(objects);
    const recorded: [string, FoundSurface[]][] = [];
    const sizes: [number, number][] = [];
    const handled = await handleSegmentationMessage(
      {
        store: jobStore,
        segmenter: {
          name: 'spy',
          async segment(image) {
            sizes.push([image.width, image.height]);
            return mockSegmenter().segment(image);
          },
        },
        recorder: { surfacesFound: async (id, found) => void recorded.push([id, found]) },
      },
      envelope({ roomId: ROOM, mediaId: MEDIA, imageKey: KEY }),
    );
    expect(handled).toBe(true);
    expect(jobStore.reads).toEqual([KEY]);
    expect(sizes).toEqual([[640, 480]]);
    expect(recorded).toEqual([
      [ROOM, await mockSegmenter().segment({ bytes: new Uint8Array(), width: 640, height: 480 })],
    ]);
  });

  it('refuses any key but a room photo’s medium variant, and leaves other events alone', async () => {
    const deps = {
      store: store(new Map()),
      segmenter: mockSegmenter(),
      recorder: { surfacesFound: async () => undefined },
    };
    for (const imageKey of [
      `private/room_photo/2026/10/${MEDIA}`,
      `private/kyc_document/2026/10/${MEDIA}.medium.webp`,
      `private/room_photo/2026/10/../x/${MEDIA}.medium.webp`,
    ]) {
      await expect(
        handleSegmentationMessage(deps, envelope({ roomId: ROOM, mediaId: MEDIA, imageKey })),
      ).rejects.toThrow(/not a room photo variant/);
    }
    expect(deps.store.reads).toEqual([]);
    expect(
      await handleSegmentationMessage(
        deps,
        envelope(
          { mediaId: MEDIA, storageKey: 'k', htmlKey: 'k.html' },
          'media.document.requested.v1',
        ),
      ),
    ).toBe(false);
    expect(await handleSegmentationMessage(deps, { nonsense: true })).toBe(false);
  });

  it('posts only what core-api takes of a provider’s answer, so a bad answer is not retried forever', async () => {
    const objects = new Map([[KEY, await webp(64, 48)]]);
    const recorded: FoundSurface[][] = [];
    const good: FoundSurface = {
      kind: 'floor',
      corners: [
        [0.2, 0.5],
        [0.8, 0.5],
        [0.95, 0.95],
        [0.05, 0.95],
      ],
    };
    const junk = [
      { kind: 'ceiling', corners: good.corners },
      { kind: 'wall', corners: good.corners.slice(0, 3) },
      { kind: 'wall', corners: [[0.1, Number.NaN], ...good.corners.slice(1)] },
      { kind: 'wall', corners: [[1.2, 0.1], ...good.corners.slice(1)] },
      { kind: 'wall', corners: [[0.1], ...good.corners.slice(1)] },
    ] as unknown as FoundSurface[];
    await handleSegmentationMessage(
      {
        store: store(objects),
        segmenter: { name: 'loose', segment: async () => [...junk, ...Array(30).fill(good)] },
        recorder: { surfacesFound: async (_id, found) => void recorded.push(found) },
      },
      envelope({ roomId: ROOM, mediaId: MEDIA, imageKey: KEY }),
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toHaveLength(MAX_FOUND);
    expect(recorded[0]!.every((f) => JSON.stringify(f) === JSON.stringify(good))).toBe(true);
  });

  it('refuses a key of another photo than the event’s', async () => {
    const other = 'med_01M4T000000000000000000RM2';
    const deps = {
      store: store(new Map()),
      segmenter: mockSegmenter(),
      recorder: { surfacesFound: async () => undefined },
    };
    await expect(
      handleSegmentationMessage(deps, envelope({ roomId: ROOM, mediaId: other, imageKey: KEY })),
    ).rejects.toThrow(/not a room photo variant/);
    expect(deps.store.reads).toEqual([]);
  });

  it('lets a failed read throw, so the queue retries it', async () => {
    await expect(
      handleSegmentationMessage(
        {
          store: store(new Map()),
          segmenter: mockSegmenter(),
          recorder: { surfacesFound: async () => undefined },
        },
        envelope({ roomId: ROOM, mediaId: MEDIA, imageKey: KEY }),
      ),
    ).rejects.toThrow(/no object/);
  });
});
