// Test certificates in Seller Hub (docs/design/material-proof.md P1–P4; TP-06): the attach form's
// reader, the words for a certificate's standing (what the buyer checked, never "verified"), which
// lines still need one before they leave, and when one may be withdrawn; the upload kind.
import { describe, expect, it } from 'vitest';
import {
  certificateFrom,
  mayWithdraw,
  standingText,
  uncovered,
  type SellerCertificate,
  type SellerCertificates,
} from '../src/lib/material-proof';
import { ERRORS, NOTICES } from '../src/lib/messages';
import { photoProblem, purposeOf, typesOf } from '../src/lib/photo-upload';

const FILE = 'med_01M4T000000000000000000F01';
const form = (values: Record<string, string>, lineNos: string[] = ['1']) => ({
  get: (name: string) => values[name] ?? null,
  getAll: (name: string) => (name === 'lineNos' ? lineNos : []),
});
const filled = {
  kind: 'mill_test',
  issuer: 'JSW Steel, Vijayanagar',
  number: 'MTC-2026-0912',
  batch: 'HT 4471',
  issuedOn: '2026-10-01',
  fileId: FILE,
};

describe('the attach form', () => {
  it('reads the lines, the kind, the issuer, number, batch, date and file', () => {
    expect(certificateFrom(form(filled, ['1', '2', '2']), '2026-11-26')).toEqual({
      ok: true,
      value: { ...filled, lineNos: [1, 2] },
    });
  });

  it('leaves out an empty date', () => {
    const read = certificateFrom(form({ ...filled, issuedOn: '' }), '2026-11-26');
    expect(read.ok && 'issuedOn' in read.value).toBe(false);
  });

  it('refuses no file, no line, a future date and a batch of only separators', () => {
    expect(certificateFrom(form({ ...filled, fileId: '' }), '2026-11-26')).toEqual({
      ok: false,
      error: 'CERTIFICATE_FILE_INVALID',
    });
    for (const bad of [
      form(filled, []),
      form({ ...filled, issuedOn: '2026-12-01' }),
      form({ ...filled, batch: '--' }),
      form({ ...filled, kind: 'verified' }),
    ]) {
      expect(certificateFrom(bad, '2026-11-26')).toEqual({
        ok: false,
        error: 'certificate_fields',
      });
    }
    expect(ERRORS.certificate_fields).toBeTruthy();
    expect(ERRORS.CERTIFICATE_REQUIRED).toBeTruthy();
    expect(NOTICES.certificate_attached).toBeTruthy();
  });
});

const certificate = (over: Partial<SellerCertificate> = {}): SellerCertificate =>
  ({
    id: 'mtc_1',
    lineNos: [1],
    kind: 'mill_test',
    issuer: 'JSW Steel',
    number: 'MTC-1',
    batch: 'HT-4471',
    issuedOn: null,
    file: { status: 'ready', url: 'https://files/x' },
    attachedAt: '2026-11-20T10:00:00.000Z',
    standing: 'unchecked',
    withdrawn: null,
    checks: [],
    ...over,
  }) as SellerCertificate;

describe('a certificate’s standing in words', () => {
  it('says what the buyer did and never that the goods are verified', () => {
    const words = [
      standingText(certificate()),
      standingText(
        certificate({
          standing: 'matches',
          checks: [
            {
              id: 'mcc_1',
              outcome: 'matches',
              batchSeen: 'HT-4471',
              documentSeen: true,
              markingSeen: true,
              note: null,
              checkerKind: 'customer',
              byYou: false,
              checkedAt: '2026-11-21T10:00:00.000Z',
            },
          ],
        }),
      ),
      standingText(
        certificate({
          standing: 'mismatch',
          checks: [
            {
              id: 'mcc_2',
              outcome: 'mismatch',
              batchSeen: null,
              documentSeen: true,
              markingSeen: false,
              note: 'No ISI mark.',
              checkerKind: 'business',
              byYou: false,
              checkedAt: '2026-11-21T10:00:00.000Z',
            },
          ],
        }),
      ),
      standingText(
        certificate({
          standing: 'withdrawn',
          withdrawn: { at: '2026-11-21T10:00:00.000Z', reason: 'Wrong heat.' },
        }),
      ),
    ];
    expect(words).toEqual([
      'Not checked by the buyer yet',
      'The buyer checked it against the goods (batch HT-4471) and found it matched',
      'The buyer found it did not match: No ISI mark.',
      'Withdrawn: Wrong heat.',
    ]);
    for (const w of words) expect(w.toLowerCase()).not.toMatch(/verified|genuine/);
  });

  it('may be withdrawn only while unchecked', () => {
    expect(mayWithdraw(certificate())).toBe(true);
    expect(mayWithdraw(certificate({ standing: 'matches' }))).toBe(false);
  });
});

describe('lines that need a certificate before they leave (P4)', () => {
  it('lists the required lines no certificate covers', () => {
    const view = {
      lines: [
        { lineNo: 1, description: 'TMT 12 mm', required: true, covered: true },
        { lineNo: 2, description: 'OPC 53', required: true, covered: false },
        { lineNo: 3, description: 'Tiles', required: false, covered: false },
      ],
    } as SellerCertificates;
    expect(uncovered(view).map((l) => l.lineNo)).toEqual([2]);
  });
});

describe('the certificate upload', () => {
  it('goes to Media as a material certificate: a PDF or a photo', () => {
    expect(purposeOf('certificate')).toBe('material_certificate');
    expect(typesOf('material_certificate')).toContain('application/pdf');
    expect(photoProblem(new Blob(['x'], { type: 'text/plain' }), 'certificate')).toBe(
      'certificate_type',
    );
    expect(photoProblem(new Blob(['%PDF'], { type: 'application/pdf' }), 'certificate')).toBe(
      undefined,
    );
  });
});
