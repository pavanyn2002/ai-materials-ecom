// The style quiz as Ops run it (docs/design/style-quiz.md §2, §4, ST1): the styles and rooms (data,
// with a label, a status and an order), the room photos the quiz shows with their tags, and the
// pickers that tag photos and collections from the active lists only. The forms are read as
// core-api takes them; it checks everything again and audits each change. Pure: unit-tested.
import type { SelectOption, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { readPosition, type Read } from './trades';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type StyleTerm = Json<'/admin/growth/style-terms'>['terms'][number];
export type StyleTermKind = StyleTerm['kind'];
export type StyleTermStatus = StyleTerm['status'];
export type StyleImage = Json<'/admin/growth/style-images'>['images'][number];
export type StyleImageStatus = StyleImage['status'];

/** core-api's limits (growth/style-rules.ts, routes-style.ts). */
export const STYLE_CODE = /^[a-z][a-z0-9_]{1,39}$/;
export const STYLE_IMAGE_ID = /^sti_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MAX_ALT = 120;
export const MIN_LABEL = 2;
export const MAX_LABEL = 60;
/** A collection's style tags and room tags, each (§2). */
export const MAX_COLLECTION_TAGS = 3;
/** The deck (§4, growth DECK_*): at most 3 photos of a style, at most 24, open with 12. */
export const DECK_PER_STYLE = 3;
export const DECK_SIZE = 24;
export const QUIZ_MIN_PHOTOS = 12;

export const TERM_KINDS: Record<StyleTermKind, { one: string; many: string }> = {
  style: { one: 'Style', many: 'Styles' },
  room: { one: 'Room', many: 'Rooms' },
};

export const TERM_STATUS: Record<StyleTermStatus, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  archived: { label: 'Archived', tone: 'neutral' },
};

export const IMAGE_STATUS: Record<StyleImageStatus, { label: string; tone: Tone }> = {
  active: { label: 'In the quiz', tone: 'success' },
  retired: { label: 'Retired', tone: 'neutral' },
};

const isOf =
  <K extends string>(record: Record<K, unknown>) =>
  (value: string): value is K =>
    Object.hasOwn(record, value);
export const isTermKind = isOf(TERM_KINDS);
export const isTermStatus = isOf(TERM_STATUS);
export const isImageStatus = isOf(IMAGE_STATUS);

/** A picker's choice; `archived` when core-api no longer takes it (it is shown, not sent). */
export interface TermOption extends SelectOption {
  archived?: true;
}

/**
 * A picker's choices (ST1): the active terms of a kind in their order; one already chosen but
 * archived since stays listed, marked, so saving does not drop it unseen.
 */
export function termOptions(
  terms: readonly StyleTerm[],
  kind: StyleTermKind,
  chosen: readonly string[] = [],
): TermOption[] {
  const mine = [...terms]
    .filter((t) => t.kind === kind)
    .sort((a, b) => a.position - b.position || a.code.localeCompare(b.code));
  return [
    ...mine.filter((t) => t.status === 'active').map((t) => ({ value: t.code, label: t.label })),
    ...chosen
      .filter((code) => !mine.some((t) => t.code === code && t.status === 'active'))
      .map((code) => ({
        value: code,
        label: `${mine.find((t) => t.code === code)?.label ?? code} (archived)`,
        archived: true as const,
      })),
  ];
}

/** Whether a style or room of that kind and code exists already (Add never overwrites one). */
export const termExists = (terms: readonly StyleTerm[], kind: string, code: string) =>
  terms.some((t) => t.kind === kind && t.code === code.trim());

/**
 * What the quiz's deck can draw now (§4, as core-api does): active photos Media made ready, of an
 * active style and room, at most DECK_PER_STYLE of a style and DECK_SIZE in all. It opens with
 * QUIZ_MIN_PHOTOS, so with at least four styles that have photos.
 */
export function deckReach(images: readonly StyleImage[], terms: readonly StyleTerm[]) {
  const active = (kind: StyleTermKind) =>
    new Set(terms.filter((t) => t.kind === kind && t.status === 'active').map((t) => t.code));
  const styles = active('style');
  const rooms = active('room');
  const perStyle = new Map<string, number>();
  for (const image of images) {
    if (image.status !== 'active' || !image.url) continue;
    if (!styles.has(image.style) || !rooms.has(image.room)) continue;
    perStyle.set(image.style, (perStyle.get(image.style) ?? 0) + 1);
  }
  const counted = [...perStyle.values()].reduce((n, c) => n + Math.min(c, DECK_PER_STYLE), 0);
  const photos = Math.min(DECK_SIZE, counted);
  return { photos, styles: perStyle.size, open: photos >= QUIZ_MIN_PHOTOS };
}

/** A term's label by code; one no longer listed reads as its code. */
export const termLabel = (terms: readonly StyleTerm[], kind: StyleTermKind, code: string) =>
  terms.find((t) => t.kind === kind && t.code === code)?.label ?? code;

export interface StyleTermFields {
  kind: string;
  code: string;
  label: string;
  status: string;
  position: string;
}

/** A style or room as `PUT /admin/growth/style-terms/:kind/:code` takes it: added or changed. */
export function readStyleTerm(fields: StyleTermFields): Read<{
  kind: StyleTermKind;
  code: string;
  label: string;
  status: StyleTermStatus;
  position: number;
}> {
  const code = fields.code.trim();
  if (!isTermKind(fields.kind) || !STYLE_CODE.test(code)) return { ok: false, error: 'style_code' };
  const label = fields.label.trim();
  if (label.length < MIN_LABEL || label.length > MAX_LABEL) {
    return { ok: false, error: 'style_label' };
  }
  const status = fields.status || 'active';
  if (!isTermStatus(status)) return { ok: false, error: 'form' };
  const position = readPosition(fields.position);
  if (position === null) return { ok: false, error: 'position' };
  return { ok: true, body: { kind: fields.kind, code, label, status, position: position ?? 0 } };
}

export interface StyleImageFields {
  style: string;
  room: string;
  alt: string;
}

/** A photo's tags and words: a style and a room code, and alt text of 1–120 characters. */
export function readStyleImage(fields: StyleImageFields): Read<StyleImageFields> {
  const style = fields.style.trim();
  const room = fields.room.trim();
  if (!STYLE_CODE.test(style) || !STYLE_CODE.test(room)) return { ok: false, error: 'style_tags' };
  const alt = fields.alt.trim();
  if (alt.length < 1 || alt.length > MAX_ALT) return { ok: false, error: 'style_alt' };
  return { ok: true, body: { style, room, alt } };
}

/** A new photo: its tags and the catalogue image uploaded (or typed by its media id). */
export function readNewStyleImage(
  fields: StyleImageFields & { mediaId: string },
): Read<StyleImageFields & { mediaId: string }> {
  const mediaId = fields.mediaId.trim();
  if (!MEDIA_ID.test(mediaId)) return { ok: false, error: 'style_photo' };
  const read = readStyleImage(fields);
  return read.ok ? { ok: true, body: { ...read.body, mediaId } } : read;
}

/** A collection's style and room tags from the editor's pickers: codes, once each, at most three. */
export function readCollectionTags(
  styles: readonly string[],
  rooms: readonly string[],
): Read<{ styles: string[]; rooms: string[] }> {
  const clean = (codes: readonly string[]) => [...new Set(codes.map((c) => c.trim()))];
  const body = { styles: clean(styles), rooms: clean(rooms) };
  const fits = (codes: string[]) =>
    codes.length <= MAX_COLLECTION_TAGS && codes.every((c) => STYLE_CODE.test(c));
  return fits(body.styles) && fits(body.rooms)
    ? { ok: true, body }
    : { ok: false, error: 'collection_styles' };
}

/** core-api's refusals on these screens as the codes the pages explain. */
export const styleError = (code: string) => (code === 'FORBIDDEN' ? 'catalogue_forbidden' : code);
