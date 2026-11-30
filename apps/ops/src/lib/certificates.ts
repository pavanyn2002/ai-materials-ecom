// Test certificates as Ops reads them (docs/design/material-proof.md §4, §10 Q5; FG-11): each
// certificate's standing and kind in words, a check in a line, the queue's filter read from the
// URL and its links. The platform verifies nothing: a certificate is what the seller attached and a
// check is what a buyer-side person said they saw (P8), so no word here says "verified" or
// "genuine". Read-only (`commerce:read`): a mismatch is the buyer's to act on. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CertificateQueue = Json<'/admin/commerce/certificates'>;
export type QueueRow = CertificateQueue['certificates'][number];
export type OrderCertificates = Json<'/admin/commerce/orders/{id}/certificates'>;
export type Standing = QueueRow['standing'];
type Check = NonNullable<QueueRow['latestCheck']>;
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const QUEUE = '/marketplace/certificates';
const CERTIFICATE_ID = /^mtc_[0-9A-HJKMNP-TV-Z]{26}$/;
/** Ops' order page; a marketplace order's goes on to its own. */
export const orderPage = (orderId: string) => `/queues/materials-orders/${orderId}`;

export const STANDING: Record<Standing, { text: string; tone: Tone }> = {
  mismatch: { text: 'Mismatch reported', tone: 'danger' },
  unchecked: { text: 'Not checked yet', tone: 'warning' },
  matches: { text: 'Checked: matches', tone: 'success' },
  withdrawn: { text: 'Withdrawn by the seller', tone: 'neutral' },
};

export const KIND: Record<QueueRow['kind'], string> = {
  mill_test: 'Mill test certificate',
  cement_test: 'Cement test certificate',
  lab_report: 'Lab report',
  bis_licence: 'BIS licence',
  maker_certificate: 'Maker’s certificate',
};

/** The views, mismatches first: what Ops look at when a buyer reports one. */
export const VIEWS: readonly Standing[] = ['mismatch', 'unchecked', 'matches', 'withdrawn'];

/** The view from the URL; mismatches unless another standing is named. */
export const standingOf = (value: string | undefined): Standing =>
  VIEWS.find((v) => v === value) ?? 'mismatch';

export function queueHref(standing: Standing, before?: string): string {
  const params = new URLSearchParams({ standing });
  if (before && CERTIFICATE_ID.test(before)) params.set('before', before);
  return `${QUEUE}?${params.toString()}`;
}

export const tabs = () =>
  VIEWS.map((v) => ({ key: v, label: STANDING[v].text, href: queueHref(v) }));

/** A check in a line: who (by kind, never a name), what they saw, and their note. */
export function checkLine(
  check: Pick<Check, 'checkerKind' | 'batchSeen' | 'documentSeen' | 'markingSeen' | 'note'>,
): string {
  const who = check.checkerKind === 'business' ? 'The buying business' : 'The customer';
  const saw = [
    check.batchSeen ? `batch ${check.batchSeen} on the goods` : null,
    check.documentSeen ? 'the document' : null,
    check.markingSeen ? 'the brand or ISI marking' : null,
  ].filter((s): s is string => s !== null);
  const seen = saw.length ? ` saw ${saw.join(', ')}` : ' read no batch and saw no document';
  return `${who}${seen}${check.note ? `: “${check.note}”` : '.'}`;
}

/** The lines a certificate names, in words. */
export const linesText = (lineNos: readonly number[]) =>
  `${lineNos.length === 1 ? 'Line' : 'Lines'} ${lineNos.join(', ')}`;
