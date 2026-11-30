// Test certificates on the buying side, the materials used on a project and the authorised-seller
// badge (docs/design/material-proof.md P5–P9; TP-06): the check form's reader, a certificate's
// standing and evidence in words, a used line's words, the badge's words and the notice after a
// check. core-api decides everything; these only read a form and say what it answered. Never
// "verified": what the seller attached and what was checked (P8). Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountMaterialProof } from '../../i18n/messages/lib-account-material-proof';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type CertificatesView = Ok<'/v1/materials-orders/{id}/certificates', 'get'>;
export type CertificateView = CertificatesView['certificates'][number];
export type UsedView = Ok<'/v1/projects/{projectId}/materials-used', 'get'>;
export type UsedLine = UsedView['lines'][number];

export const CERTIFICATE_ID = /^mtc_[0-9A-HJKMNP-TV-Z]{26}$/;
const BATCH = /^[A-Za-z0-9][A-Za-z0-9 ./-]{0,59}$/;

const t = (locale: Locale) => translator(locale, libAccountMaterialProof);
const dayOf = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'en' ? 'en-IN' : `${locale}-IN`, {
    dateStyle: 'medium',
    // i18n-ignore: a time zone id
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** What the buyer just did, as the page's address says. */
export const CERTIFICATE_NOTICES = ['checked', 'evidence', 'note', 'withdrawn', 'failed'] as const;
export type CertificateNotice = (typeof CERTIFICATE_NOTICES)[number];
export const certificateNotice = (value: string | undefined): CertificateNotice | null =>
  (CERTIFICATE_NOTICES as readonly string[]).includes(value ?? '')
    ? (value as CertificateNotice)
    : null;

/** core-api's refusal as the page's notice. */
export function noticeOfCode(code: string | undefined): CertificateNotice {
  if (code === 'CHECK_NO_EVIDENCE') return 'evidence';
  if (code === 'CHECK_NOTE_REQUIRED') return 'note';
  if (code === 'CERTIFICATE_WITHDRAWN') return 'withdrawn';
  return 'failed';
}

export const noticeText = (notice: CertificateNotice, locale: Locale) =>
  t(locale)('notice', { notice });

export interface CheckBody {
  outcome: 'matches' | 'mismatch';
  batchSeen?: string;
  documentSeen: boolean;
  markingSeen: boolean;
  note?: string;
}

type FormLike = { get(name: string): FormDataEntryValue | null };

/**
 * The check form: what was found, the batch read on the goods, whether the certificate and the
 * marking were seen, and a note. Null for a form no check can come from; the evidence rules
 * themselves are core-api's (P6), so a check without evidence still goes and comes back refused.
 */
export function checkFrom(form: FormLike): CheckBody | null {
  const outcome = String(form.get('outcome') ?? '');
  if (outcome !== 'matches' && outcome !== 'mismatch') return null;
  const batch = String(form.get('batchSeen') ?? '').trim();
  const note = String(form.get('note') ?? '').trim();
  if (batch && !BATCH.test(batch)) return null;
  if (note && (note.length < 3 || note.length > 500)) return null;
  return {
    outcome,
    ...(batch ? { batchSeen: batch } : {}),
    documentSeen: form.get('documentSeen') === 'on',
    markingSeen: form.get('markingSeen') === 'on',
    ...(note ? { note } : {}),
  };
}

/** The certificate's heading: its kind, number and batch. */
export function headingText(c: CertificateView, locale: Locale): string {
  const say = t(locale);
  return say('heading', { kind: say('kind', { kind: c.kind }), number: c.number, batch: c.batch });
}

/** Who issued it and when. */
export const issuerText = (c: CertificateView, locale: Locale): string =>
  c.issuedOn
    ? t(locale)('issuedOn', { issuer: c.issuer, date: dayOf(c.issuedOn, locale) })
    : t(locale)('issuer', { issuer: c.issuer });

/** Where it stands: withdrawn, unchecked, or the latest check, by you or the buyer's team. */
export function standingText(c: CertificateView, locale: Locale): string {
  const say = t(locale);
  if (c.standing === 'withdrawn') return say('withdrawn', { reason: c.withdrawn?.reason ?? '' });
  const latest = c.checks[0];
  if (!latest || c.standing === 'unchecked') return say('unchecked');
  const date = dayOf(latest.checkedAt, locale);
  const note = latest.note ?? '';
  if (latest.outcome === 'matches') {
    return latest.byYou ? say('matchesByYou', { date }) : say('matchesByBuyer', { date });
  }
  return latest.byYou
    ? say('mismatchByYou', { date, note })
    : say('mismatchByBuyer', { date, note });
}

/** What the latest check saw: the batch read, the certificate, the marking. */
export function evidenceText(c: CertificateView, locale: Locale): string | null {
  const latest = c.checks[0];
  if (!latest || c.standing === 'withdrawn') return null;
  const text = t(locale)('evidence', {
    batch: latest.batchSeen ?? 'none',
    document: latest.documentSeen ? 'yes' : 'no',
    marking: latest.markingSeen ? 'yes' : 'no',
  }).trim();
  return text || null;
}

/** A used line's source and delivery day. */
export const sourceText = (line: UsedLine, locale: Locale): string =>
  t(locale)('usedSource', {
    source: line.source,
    date: line.deliveredAt ? dayOf(line.deliveredAt, locale) : '',
  });

/** The seller's badge for the line's brand, in words; null without one. */
export const authorisedText = (line: UsedLine, locale: Locale): string | null =>
  line.authorised && line.brand
    ? t(locale)('authorised', { role: line.authorised, brand: line.brand })
    : null;

/** A search card's badge (P7). */
export const badgeText = (role: 'distributor' | 'dealer', locale: Locale): string =>
  t(locale)('badge', { role });
