// A seller's test certificates on an order (docs/design/material-proof.md P1–P4; TP-06): the
// attach form's reader, the words for a certificate's kind and its standing, and what the panel
// offers. core-api decides; these only read a form and choose words. Never "verified": the
// platform records what the seller attached and what the buyer checked (P8).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SellerCertificates = Ok<'/v1/orgs/{orgId}/seller-orders/{id}/certificates', 'get'>;
export type SellerCertificate = SellerCertificates['certificates'][number];
export type CertificateKind = SellerCertificate['kind'];

export const CERTIFICATE_ID = /^mtc_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
const BATCH = /^[A-Za-z0-9][A-Za-z0-9 ./-]{0,59}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const KIND_TEXT: Record<CertificateKind, string> = {
  mill_test: 'Mill test certificate',
  cement_test: 'Cement test certificate',
  lab_report: 'Laboratory test report',
  bis_licence: 'BIS licence',
  maker_certificate: 'Maker’s certificate',
};
export const CERTIFICATE_KINDS = Object.keys(KIND_TEXT) as CertificateKind[];

/** A certificate's standing in the seller's words: what the buyer did, never "verified". */
export function standingText(c: SellerCertificate): string {
  const latest = c.checks[0];
  switch (c.standing) {
    case 'withdrawn':
      return `Withdrawn: ${c.withdrawn?.reason ?? ''}`.trim();
    case 'unchecked':
      return 'Not checked by the buyer yet';
    case 'matches':
      return `The buyer checked it against the goods${latest?.batchSeen ? ` (batch ${latest.batchSeen})` : ''} and found it matched`;
    case 'mismatch':
      return `The buyer found it did not match${latest?.note ? `: ${latest.note}` : ''}`;
  }
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };
type FormLike = {
  get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[];
};

export interface CertificateBody {
  lineNos: number[];
  kind: CertificateKind;
  issuer: string;
  number: string;
  batch: string;
  issuedOn?: string;
  fileId: string;
}

const text = (form: FormLike, name: string) => String(form.get(name) ?? '').trim();

/** The attach form: the lines ticked, the kind, issuer, number, batch, date and the file. */
export function certificateFrom(form: FormLike, today: string): Read<CertificateBody> {
  const lineNos = [
    ...new Set(
      form
        .getAll('lineNos')
        .map(String)
        .filter((n) => /^\d{1,4}$/.test(n))
        .map(Number),
    ),
  ];
  const kind = text(form, 'kind') as CertificateKind;
  const issuer = text(form, 'issuer');
  const number = text(form, 'number');
  const batch = text(form, 'batch');
  const issuedOn = text(form, 'issuedOn');
  const fileId = text(form, 'fileId');
  if (!MEDIA_ID.test(fileId)) return { ok: false, error: 'CERTIFICATE_FILE_INVALID' };
  if (
    lineNos.length === 0 ||
    !CERTIFICATE_KINDS.includes(kind) ||
    issuer.length < 2 ||
    issuer.length > 120 ||
    number.length < 1 ||
    number.length > 60 ||
    !BATCH.test(batch) ||
    (issuedOn !== '' && (!DAY.test(issuedOn) || issuedOn > today))
  ) {
    return { ok: false, error: 'certificate_fields' };
  }
  return {
    ok: true,
    value: {
      lineNos,
      kind,
      issuer,
      number,
      batch,
      ...(issuedOn ? { issuedOn } : {}),
      fileId,
    },
  };
}

/** Which lines still need a certificate before they leave (P4). */
export const uncovered = (view: SellerCertificates) =>
  view.lines.filter((l) => l.required && !l.covered);

/** A certificate may be withdrawn while no buyer has checked it (P3). */
export const mayWithdraw = (c: SellerCertificate) => c.standing === 'unchecked';
