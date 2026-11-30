// The customer's warranty wallet (docs/design/warranties.md §4): each warranty's state and cover
// in words, where it came from, and the documents a customer may keep on it. core-api stays the
// authority (W1–W2, its own documents); these rules only decide what to show and offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountWarranties } from '../../i18n/messages/lib-account-warranties';
import { PUBLIC_SETTING_DEFAULTS } from '../public-settings';
import { calendarDay, type Tone } from './format';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer R } } };
}
  ? R
  : never;

export type WarrantyDetail = Ok<'/v1/warranties/{id}', 'get'>;
export type Warranty = WarrantyDetail['warranty'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const WARRANTY_ID = new RegExp(`^wty_${ULID}$`);
const MEDIA_ID = new RegExp(`^med_${ULID}$`);

/** What Media takes as an `attachment` (media.md §2.1): a PDF or a photo, up to 10 MB. */
export const DOCUMENT_TYPES: readonly string[] = ['application/pdf', 'image/jpeg', 'image/png'];
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** The most documents the schema allows on a warranty; the setting in force is at most this. */
const DOCUMENTS_CAP = 10;

const t = (locale: Locale) => translator(locale, libAccountWarranties);

const WARRANTY_TONE: Record<Warranty['status'], Tone> = {
  active: 'safe',
  expired: 'neutral',
  void: 'neutral',
};

/** A warranty's state in words, and its tone. */
export const warrantyStatus = (
  status: Warranty['status'],
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: WARRANTY_TONE[status],
});

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** "12 months", "1 month", "2 years". */
export function monthsText(months: number, locale: Locale): string {
  if (months % 12 === 0) return t(locale)('years', { n: months / 12 });
  return t(locale)('months', { n: months });
}

/**
 * One line on the cover: until when, and how soon it ends (within the reminder's lead time, a
 * setting); or why it no longer applies.
 */
export function coverLine(
  w: Warranty,
  today: string,
  locale: Locale,
  soonDays = PUBLIC_SETTING_DEFAULTS.warrantyReminderDays,
): string {
  const say = t(locale);
  if (w.status === 'void') {
    return w.voidReason === 'returned' ? say('voidReturned') : say('voidOther');
  }
  if (w.status === 'expired' || today > w.endsOn) {
    return say('endedOn', { date: calendarDay(w.endsOn) });
  }
  if (today < w.startsOn) return say('startsOn', { date: calendarDay(w.startsOn) });
  const left = daysBetween(today, w.endsOn);
  if (left === 0) return say('untilToday', { date: calendarDay(w.endsOn) });
  return left <= soonDays
    ? say('untilSoon', { date: calendarDay(w.endsOn), left })
    : say('until', { date: calendarDay(w.endsOn) });
}

/** What the warranty is for, and who answers for it. */
export const kindLine = (w: Pick<Warranty, 'kind'>, locale: Locale) =>
  w.kind === 'product' ? t(locale)('kindProduct') : t(locale)('kindWorkmanship');

/** The page of the order, project or job it came from, where its invoices are. */
export function sourceLink(
  w: Pick<Warranty, 'sourceKind' | 'sourceId'>,
  checkoutId: string | null,
  locale: Locale,
): { href: string; label: string } {
  const say = t(locale);
  switch (w.sourceKind) {
    case 'order_line':
      return checkoutId
        ? { href: `/account/orders/${checkoutId}`, label: say('sourceOrder') }
        : { href: `/account/materials-orders/${w.sourceId}`, label: say('sourceMaterialsOrder') };
    case 'project':
      return { href: `/account/projects/${w.sourceId}`, label: say('sourceProject') };
    case 'quick_job':
      return { href: `/account/jobs/${w.sourceId}`, label: say('sourceJob') };
  }
}

/** Why Media would refuse this file as a document, as an error code; else undefined. */
export const documentProblem = (file: { type: string; size: number }): string | undefined =>
  !DOCUMENT_TYPES.includes(file.type) || file.size < 1 || file.size > MAX_DOCUMENT_BYTES
    ? 'warranty_document_type'
    : undefined;

/** The document ids a form submits: media ids only, each once, at most the cap. */
export function parseDocumentIds(values: readonly FormDataEntryValue[]): string[] | undefined {
  const ids = [...new Set(values.map(String))];
  return ids.length <= DOCUMENTS_CAP && ids.every((id) => MEDIA_ID.test(id)) ? ids : undefined;
}

/**
 * The save's form: the warranty, the version the page showed and the whole list, each id once.
 * Built from the page's own list every time, so nothing a browser added earlier comes back.
 */
export function documentForm(warrantyId: string, version: number, ids: readonly string[]) {
  const form = new FormData();
  form.set('warrantyId', warrantyId);
  form.set('version', String(version));
  for (const id of new Set(ids)) form.append('documentId', id);
  return form;
}

/** Active first by the nearest end, as core-api sends them; counted for the page's head. */
export const inForce = (list: readonly Warranty[]) => list.filter((w) => w.covered).length;

/**
 * Uploads one document from the browser through web's own route (media.md §4); its media id once
 * Media has it, or the code the page turns into words.
 */
export async function uploadDocument(
  file: Blob,
  send: typeof fetch = fetch,
): Promise<{ id: string } | { error: string }> {
  const problem = documentProblem(file);
  if (problem) return { error: problem };
  const res = await send('/api/uploads/document', {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  }).catch(() => undefined);
  if (!res) return { error: 'upload_failed' };
  const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown };
  if (res.ok && typeof body.id === 'string') return { id: body.id };
  return { error: typeof body.error === 'string' ? body.error : 'upload_failed' };
}
