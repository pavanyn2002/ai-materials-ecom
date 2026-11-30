// Surface finding on a customer's room photo (docs/design/own-photo-visualiser.md §5, R4): the
// segmentation provider looks at the photo's EXIF-free medium variant and answers the floor and
// walls it sees as four corners each, fractions of the photo, top-left first and clockwise on
// screen. It cannot know their real sizes; the customer gives those. Behind an interface: the
// deterministic mock locally and in tests, a hosted model or a Python ML worker in production once
// procured (PRD §14.3); `off` answers nothing, so customers mark by hand.
import { parseEvent } from '@platform/contracts';
import { partOn, type Edition } from '@platform/kernel';
import sharp from 'sharp';
import { MAX_INPUT_PIXELS, type JobStore } from './media';

export type FoundKind = 'floor' | 'wall';
export type Corner = [number, number];

export interface FoundSurface {
  kind: FoundKind;
  /** Top-left, top-right, bottom-right, bottom-left, as fractions of the photo (0–1). */
  corners: Corner[];
}

export interface Segmenter {
  readonly name: string;
  segment(image: { bytes: Uint8Array; width: number; height: number }): Promise<FoundSurface[]>;
}

/** Where workers records what was found; the server wires it to core-api's internal route. */
export interface SurfaceRecorder {
  /** Resolves once recorded; a room deleted meanwhile is done too (404 is not an error). */
  surfacesFound(roomId: string, surfaces: FoundSurface[]): Promise<void>;
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * The mock (deterministic, ignores what the photo shows): the floor as the lower part of the frame
 * seen in perspective, and the back wall above it. A wider photo shows more of the floor's width.
 * Same photo size, same answer, so tests can name the corners.
 */
export function mockSegmenter(): Segmenter {
  return {
    name: 'mock',
    async segment({ width, height }) {
      if (width < 1 || height < 1) return [];
      // The far edge of the floor sits a little lower on a portrait photo.
      const horizon = round(width >= height ? 0.55 : 0.6);
      const inset = round(width >= height ? 0.22 : 0.15);
      const floor: FoundSurface = {
        kind: 'floor',
        corners: [
          [inset, horizon],
          [round(1 - inset), horizon],
          [0.98, 0.97],
          [0.02, 0.97],
        ],
      };
      const wall: FoundSurface = {
        kind: 'wall',
        corners: [
          [inset, 0.08],
          [round(1 - inset), 0.08],
          [round(1 - inset), horizon],
          [inset, horizon],
        ],
      };
      return [floor, wall];
    },
  };
}

/** No provider: nothing found, so the customer marks the floor by hand. */
export const noSegmenter = (): Segmenter => ({ name: 'off', segment: async () => [] });

export const SEGMENTATION_PROVIDERS = ['off', 'mock'] as const;
export type SegmentationProvider = (typeof SEGMENTATION_PROVIDERS)[number];

export const segmenterFor = (provider: SegmentationProvider): Segmenter =>
  provider === 'mock' ? mockSegmenter() : noSegmenter();

/** Only a room photo's variant is read: an event naming any other key is refused. */
const ROOM_PHOTO_VARIANT =
  /^private\/room_photo\/\d{4}\/\d{2}\/(med_[0-9A-HJKMNP-TV-Z]{26})\.medium\.webp$/;

/** The most found surfaces core-api's internal route takes in one answer. */
export const MAX_FOUND = 20;

const KINDS: readonly string[] = ['floor', 'wall'];
const isCorner = (p: unknown): p is Corner =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1);

/**
 * A provider's answer is not trusted: only surfaces core-api takes are posted (a known kind, four
 * corners inside the photo), at most MAX_FOUND, so one bad surface cannot make the whole answer
 * refused and retried until it is dead-lettered. core-api still keeps only the usable ones (R4).
 */
export function trustedFound(found: unknown): FoundSurface[] {
  if (!Array.isArray(found)) return [];
  return (found as unknown[])
    .filter(
      (f): f is FoundSurface =>
        typeof f === 'object' &&
        f !== null &&
        KINDS.includes((f as FoundSurface).kind) &&
        Array.isArray((f as FoundSurface).corners) &&
        (f as FoundSurface).corners.length === 4 &&
        (f as FoundSurface).corners.every(isCorner),
    )
    .slice(0, MAX_FOUND)
    .map((f) => ({ kind: f.kind, corners: f.corners.map(([x, y]) => [x, y] as Corner) }));
}

/**
 * Room photos are the Materials product's (editions.md §4.3): without it nothing asks for surfaces,
 * so the job is not started, and a stray request is passed by (the media handler ignores it).
 */
export const segmentationOn = (edition: Edition): boolean => partOn(edition, 'rooms');

export interface SegmentationDeps {
  store: JobStore;
  segmenter: Segmenter;
  recorder: SurfaceRecorder;
}

/**
 * Handles one queue message: `media.segmentation.requested.v1` runs the provider on the photo's
 * medium variant and records what it found; any other event is not this job's (false). A failed
 * read or provider throws, so the queue retries and then dead-letters it; the customer can always
 * mark by hand meanwhile.
 */
export async function handleSegmentationMessage(
  deps: SegmentationDeps,
  raw: unknown,
): Promise<boolean> {
  const parsed = parseEvent(raw);
  if (!parsed.ok || parsed.event.type !== 'media.segmentation.requested.v1') return false;
  const { roomId, mediaId, imageKey } = parsed.event.data;
  if (ROOM_PHOTO_VARIANT.exec(imageKey)?.[1] !== mediaId) {
    throw new Error('segmentation refused: not a room photo variant');
  }
  const bytes = await deps.store.get(imageKey);
  const meta = await sharp(bytes, {
    failOn: 'error',
    limitInputPixels: MAX_INPUT_PIXELS,
  }).metadata();
  const found = await deps.segmenter.segment({
    bytes,
    width: meta.width ?? 0,
    height: meta.height ?? 0,
  });
  await deps.recorder.surfacesFound(roomId, trustedFound(found));
  return true;
}
