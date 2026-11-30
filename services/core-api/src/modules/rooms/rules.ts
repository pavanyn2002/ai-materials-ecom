// The own-photo visualiser's rules (docs/design/own-photo-visualiser.md R3–R5): what a provider's
// found surfaces may be, what the customer's marked surfaces must be (the preset scenes' V2, with
// exactly one floor, whose marking gives the photo its perspective), and what a saved layout
// holds. Pure: unit-tested.
import { stateMachine } from '@platform/kernel';
import {
  isConvexClockwise,
  MAX_SURFACES,
  MIN_SURFACE_AREA,
  signedArea,
  SKU,
  SLUG,
  surfaceProblems,
  SURFACE_KINDS,
  type Point,
  type Problem,
  type SceneSurface,
  type SurfaceKind,
} from '../catalogue';

/** R6: rooms a customer keeps at once (saved or not); deleting one frees its place. */
export const MAX_ROOMS = 20;
/** The retention job's batch. */
export const SWEEP_BATCH = 100;
/** A room still waiting for its photo this long is asked about again (the hook's backstop). */
export const WAITING_RECHECK_MS = 5 * 60_000;

export const SEGMENTATIONS = ['waiting', 'requested', 'found', 'none'] as const;
export type Segmentation = (typeof SEGMENTATIONS)[number];

/** R4: the photo is processed, surface finding is asked once, and its answer is final. */
export const segmentationMachine = stateMachine<Segmentation>('own room segmentation', {
  waiting: ['requested'],
  requested: ['found', 'none'],
  found: [],
  none: [],
});

/** A surface the provider found: its kind and four corners, no size. */
export interface FoundSurface {
  kind: SurfaceKind;
  corners: Point[];
}

/** A marked surface is a preset scene's surface (room-visualiser.md V2). */
export type RoomSurface = SceneSurface;

/** What is laid on one surface, as saved: a product, or one of its variants. */
export interface LayoutEntry {
  surfaceKey: string;
  productSlug: string;
  sku: string | null;
}

const problem = (field: string, code: string, message: string): Problem => ({
  field,
  code,
  message,
});

/** A found surface the visualiser can show: four corners inside, convex, clockwise, big enough. */
export function foundUsable(found: FoundSurface): boolean {
  const { corners } = found;
  return (
    SURFACE_KINDS.includes(found.kind) &&
    corners.length === 4 &&
    corners.every((p) => p.length === 2 && p.every((v) => v >= 0 && v <= 1)) &&
    isConvexClockwise(corners) &&
    signedArea(corners) >= MIN_SURFACE_AREA
  );
}

/** R4: what is kept of a provider's answer: its usable surfaces, at most MAX_SURFACES. */
export const usableFound = (found: readonly FoundSurface[]): FoundSurface[] =>
  found
    .filter(foundUsable)
    .slice(0, MAX_SURFACES)
    .map((f) => ({ kind: f.kind, corners: f.corners.map(([x, y]) => [x!, y!] as Point) }));

/**
 * R3: the customer's surfaces are V2's, and exactly one is the floor: its four corners and real
 * size are the photo's perspective and scale.
 */
export function roomSurfaceProblems(surfaces: readonly RoomSurface[]): Problem[] {
  const problems = surfaceProblems(surfaces, true);
  const floors = surfaces.filter((s) => s.kind === 'floor').length;
  if (surfaces.length > 0 && floors !== 1) {
    problems.push(
      problem('surfaces', 'floor_count', 'Mark the floor once: it sets the room’s perspective.'),
    );
  }
  return problems;
}

/** R5: a layout names the room's own surfaces, each once, with a product's slug and SKU. */
export function layoutProblems(
  layout: readonly LayoutEntry[],
  surfaces: readonly RoomSurface[],
): Problem[] {
  const problems: Problem[] = [];
  if (layout.length === 0) {
    problems.push(problem('layout', 'layout_empty', 'Lay a product in the room first.'));
  }
  const keys = new Set(surfaces.map((s) => s.key));
  const seen = new Set<string>();
  layout.forEach((entry, index) => {
    const at = `layout.${index}`;
    if (!keys.has(entry.surfaceKey)) {
      problems.push(problem(`${at}.surfaceKey`, 'surface_unknown', 'No such surface here.'));
    } else if (seen.has(entry.surfaceKey)) {
      problems.push(problem(`${at}.surfaceKey`, 'surface_twice', 'One product a surface.'));
    }
    seen.add(entry.surfaceKey);
    if (!SLUG.test(entry.productSlug) || (entry.sku !== null && !SKU.test(entry.sku))) {
      problems.push(problem(`${at}.productSlug`, 'product_invalid', 'Not a product.'));
    }
  });
  return problems;
}

/** A saved layout keeps only what still lies on a surface the room has. */
export const layoutOn = (layout: readonly LayoutEntry[], surfaces: readonly RoomSurface[]) =>
  layout.filter((entry) => surfaces.some((s) => s.key === entry.surfaceKey));
