// Test certificates on the buying side, materials used and the authorised badge in the storefront
// (docs/design/material-proof.md P5–P9; TP-06): the check form's reader, core-api's refusals as
// notices, a certificate's standing and evidence in English, Hindi and Kannada, the materials used
// line's words and the search card's badge. Nothing ever says the goods are verified or genuine.
import { describe, expect, it } from 'vitest';
import { libAccountMaterialProof } from '../src/i18n/messages/lib-account-material-proof';
import {
  authorisedText,
  badgeText,
  certificateNotice,
  checkFrom,
  evidenceText,
  headingText,
  noticeOfCode,
  sourceText,
  standingText,
  type CertificateView,
  type UsedLine,
} from '../src/lib/account/material-proof';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe('the check form (P5, P6)', () => {
  it('reads what was found, the batch read, what was seen and a note', () => {
    expect(
      checkFrom(
        form({ outcome: 'matches', batchSeen: ' HT 4471 ', documentSeen: 'on', markingSeen: '' }),
      ),
    ).toEqual({ outcome: 'matches', batchSeen: 'HT 4471', documentSeen: true, markingSeen: false });
    expect(
      checkFrom(form({ outcome: 'mismatch', note: 'No ISI mark on the bags.', markingSeen: 'on' })),
    ).toEqual({
      outcome: 'mismatch',
      documentSeen: false,
      markingSeen: true,
      note: 'No ISI mark on the bags.',
    });
  });

  it('refuses a form no check comes from', () => {
    expect(checkFrom(form({ outcome: 'verified' }))).toBeNull();
    expect(checkFrom(form({ outcome: 'matches', batchSeen: '--' }))).toBeNull();
    expect(checkFrom(form({ outcome: 'mismatch', note: 'no' }))).toBeNull();
  });

  it('turns core-api’s refusals into the page’s notices', () => {
    expect(noticeOfCode('CHECK_NO_EVIDENCE')).toBe('evidence');
    expect(noticeOfCode('CHECK_NOTE_REQUIRED')).toBe('note');
    expect(noticeOfCode('CERTIFICATE_WITHDRAWN')).toBe('withdrawn');
    expect(noticeOfCode('FORBIDDEN')).toBe('failed');
    expect(certificateNotice('checked')).toBe('checked');
    expect(certificateNotice('<script>')).toBeNull();
  });
});

const certificate = (over: Partial<CertificateView> = {}): CertificateView =>
  ({
    id: 'mtc_1',
    lineNos: [1],
    kind: 'mill_test',
    issuer: 'JSW Steel',
    number: 'MTC-1',
    batch: 'HT-4471',
    issuedOn: '2026-10-01',
    file: { status: 'ready', url: 'https://files/x' },
    attachedAt: '2026-11-20T10:00:00.000Z',
    standing: 'unchecked',
    withdrawn: null,
    checks: [],
    ...over,
  }) as CertificateView;

const check = (over: Partial<CertificateView['checks'][number]> = {}) => ({
  id: 'mcc_1',
  outcome: 'matches' as const,
  batchSeen: 'HT-4471',
  documentSeen: true,
  markingSeen: true,
  note: null,
  checkerKind: 'customer' as const,
  byYou: true,
  checkedAt: '2026-11-21T06:30:00.000Z',
  ...over,
});

describe('a certificate in words', () => {
  it('names the document and where it stands, by you or the buyer’s team', () => {
    expect(headingText(certificate(), 'en')).toBe('Mill test certificate MTC-1, batch HT-4471');
    expect(standingText(certificate(), 'en')).toBe('Not checked yet');
    expect(standingText(certificate({ standing: 'matches', checks: [check()] }), 'en')).toBe(
      'You checked it on 21 Nov 2026: it matched',
    );
    expect(
      standingText(
        certificate({
          standing: 'mismatch',
          checks: [
            check({
              outcome: 'mismatch',
              byYou: false,
              checkerKind: 'business',
              note: 'No ISI mark.',
            }),
          ],
        }),
        'en',
      ),
    ).toBe('Checked on 21 Nov 2026 by the buyer’s site team: it did not match (No ISI mark.)');
    expect(
      standingText(
        certificate({
          standing: 'withdrawn',
          withdrawn: { at: '2026-11-21T00:00:00.000Z', reason: 'Wrong heat.' },
        }),
        'en',
      ),
    ).toBe('Withdrawn by the seller: Wrong heat.');
  });

  it('says what the check saw', () => {
    expect(evidenceText(certificate({ standing: 'matches', checks: [check()] }), 'en')).toBe(
      'Batch read on the goods: HT-4471. Certificate seen. Brand or ISI mark seen.',
    );
    expect(
      evidenceText(
        certificate({
          standing: 'matches',
          checks: [check({ batchSeen: null, markingSeen: false })],
        }),
        'en',
      ),
    ).toBe('Certificate seen.');
    expect(evidenceText(certificate(), 'en')).toBeNull();
  });

  it('speaks Hindi and Kannada too', () => {
    for (const locale of ['hi', 'kn'] as const) {
      const words = [
        headingText(certificate(), locale),
        standingText(certificate({ standing: 'matches', checks: [check()] }), locale),
        badgeText('dealer', locale),
      ];
      for (const w of words) {
        expect(w.length).toBeGreaterThan(3);
        expect(w).not.toMatch(/\{|\}/);
      }
    }
  });

  it('never says verified or genuine (P8)', () => {
    const english = JSON.stringify(libAccountMaterialProof).toLowerCase();
    expect(english).not.toMatch(/verified|genuine|authentic/);
  });
});

describe('materials used and the badge (P7, P9)', () => {
  const line = {
    orderId: 'mto_1',
    source: 'contractor',
    deliveredAt: '2026-11-20T06:30:00.000Z',
    sellerName: 'Sri Steel Traders',
    authorised: 'distributor',
    lineNo: 1,
    description: 'TMT bar 12 mm',
    brand: 'JSW',
    quantity: 40,
    unit: 'NOS',
    batches: ['HT-4471'],
    certificates: [],
  } as UsedLine;

  it('says whose order it was, when it came and the seller’s badge', () => {
    expect(sourceText(line, 'en')).toBe('Bought by your contractor, delivered 20 Nov 2026');
    expect(authorisedText(line, 'en')).toBe('Authorised distributor of JSW');
    expect(authorisedText({ ...line, authorised: null }, 'en')).toBeNull();
  });

  it('labels a search card', () => {
    expect(badgeText('dealer', 'en')).toBe('Sold by an authorised dealer');
    expect(badgeText('distributor', 'en')).toBe('Sold by an authorised distributor');
  });
});
