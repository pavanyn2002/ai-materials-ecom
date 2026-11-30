// A marketplace order's price increases in Ops (docs/design/gst-documents.md §3; FG-05): every
// state has words and a tone, one being paid or paid without its document says the release waits,
// and the card as it renders: nothing without one, a note when unreadable, the debit note's number.
// One stuck paid is issued now or voided with a reason (money-edges.md M5, FG-12).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DebitNote } from '../src/lib/debit-notes';

const { CLEAR_PERMISSION, clearable, clearedLine, DEBIT_STATE, holdsRelease, readClear, voiding } =
  await import('../src/lib/debit-notes');
const { errorText, noticeText } = await import('../src/lib/messages');
const { DebitNotesCard } = await import('../src/components/debit-notes-card');
const { INVOICE_KIND } = await import('../src/lib/einvoices');

const note = (over: Partial<DebitNote> = {}): DebitNote => ({
  id: 'odn_01M4T000000000000000000001',
  orderId: 'mto_01M4T000000000000000000001',
  status: 'proposed',
  reason: 'Maker’s price list revised',
  lines: [
    {
      lineNo: 1,
      description: 'TMT bar 12 mm',
      quantity: '0',
      unit: 'KGS',
      taxablePaise: '50000',
      gstPaise: '9000',
    },
  ],
  amountPaise: '59000',
  proposedAt: '2026-10-14T06:00:00.000Z',
  payBy: null,
  paidAt: null,
  decidedAt: null,
  debitNote: null,
  issuedAt: null,
  cleared: null,
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('price increases (FG-05)', () => {
  it('names every state, and the release waits only while one is being paid or issued', () => {
    for (const status of Object.keys(DEBIT_STATE) as DebitNote['status'][]) {
      expect(DEBIT_STATE[status].text).toBeTruthy();
      expect(holdsRelease({ status })).toBe(status === 'accepted' || status === 'paid');
    }
    expect(INVOICE_KIND.debit_note).toBe('Debit note');
  });

  it('renders each increase with its reason, lines and amount, and its debit note once issued', () => {
    const html = renderToStaticMarkup(
      <DebitNotesCard
        notes={[
          note({ status: 'paid' }),
          note({
            id: 'odn_01M4T000000000000000000002',
            status: 'issued',
            debitNote: { invoiceId: 'inv_1', number: 'DN/2627/000001' },
          }),
        ]}
      />,
    );
    expect(html).toContain('Price increases');
    expect(html).toContain('Maker’s price list revised');
    expect(html).toContain('TMT bar 12 mm');
    expect(html).toContain('Paid, debit note being issued');
    expect(html).toContain('The order is not released until this is issued.');
    expect(html).toContain('DN/2627/000001');
  });

  it('shows nothing without an increase, and says so when they cannot be read', () => {
    expect(renderToStaticMarkup(<DebitNotesCard notes={[]} />)).toBe('');
    expect(renderToStaticMarkup(<DebitNotesCard notes={null} />)).toContain('cannot be read');
  });

  it('names the voided state, and lets only a paid note be cleared (FG-12 M5)', () => {
    expect(DEBIT_STATE.voided.text).toMatch(/Voided/);
    expect(holdsRelease({ status: 'voided' })).toBe(false);
    for (const status of Object.keys(DEBIT_STATE) as DebitNote['status'][]) {
      expect(clearable({ status })).toBe(status === 'paid');
    }
    expect(CLEAR_PERMISSION).toBe('commerce:claims:resolve');
    const being = { at: '2026-11-25T06:00:00.000Z', reason: 'Payments refused', refundId: null };
    expect(voiding(note({ status: 'paid', cleared: being }))).toBe(true);
    expect(voiding(note({ status: 'paid' }))).toBe(false);
    expect(voiding(note({ status: 'voided', cleared: being }))).toBe(false);
  });

  it('reads the clear form only as core-api takes it', () => {
    expect(readClear(form({ action: 'issue', reason: '  Stuck since Monday ' }))).toEqual({
      action: 'issue',
      reason: 'Stuck since Monday',
    });
    expect(readClear(form({ action: 'void', reason: 'Buyer asked' }))).toEqual({
      action: 'void',
      reason: 'Buyer asked',
    });
    expect(readClear(form({ action: 'void', reason: 'no' }))).toBeNull();
    expect(readClear(form({ action: 'void', reason: 'x'.repeat(501) }))).toBeNull();
    expect(readClear(form({ action: 'refund', reason: 'Buyer asked' }))).toBeNull();
    expect(readClear(form({ reason: 'Buyer asked' }))).toBeNull();
  });

  it('says how Ops cleared a note, and why', () => {
    const cleared = { at: '2026-11-25T06:00:00.000Z', reason: 'Stuck', refundId: 'rfd_1' };
    expect(clearedLine(note({ status: 'paid' }))).toBeNull();
    expect(clearedLine(note({ status: 'voided', cleared }))).toBe('Voided by Ops: “Stuck”');
    expect(clearedLine(note({ status: 'issued', cleared }))).toBe('Issued by Ops: “Stuck”');
    expect(clearedLine(note({ status: 'paid', cleared }))).toBe('Being voided by Ops: “Stuck”');
  });

  it('offers Issue now and Void, each with a reason, on a paid note for the claims permission', () => {
    const action = vi.fn();
    const clearing = { orderId: 'mto_01M4T000000000000000000001', action };
    const html = renderToStaticMarkup(
      <DebitNotesCard notes={[note({ status: 'paid' })]} clearing={clearing} />,
    );
    expect(html).toContain('Issue now');
    expect(html).toContain('Issue the debit note now');
    expect(html).toContain('Void the increase');
    expect(html).toContain('₹590.00 goes back to the buyer');
    expect(html.match(/name="reason"/g)).toHaveLength(2);
    expect(html.match(/required=""/g)).toHaveLength(2);
    expect(html).toContain('value="issue"');
    expect(html).toContain('value="void"');
    expect(html).toContain('value="odn_01M4T000000000000000000001"');
    // Without the permission, or on a note not paid, no form.
    expect(
      renderToStaticMarkup(<DebitNotesCard notes={[note({ status: 'paid' })]} />),
    ).not.toContain('<form');
    expect(
      renderToStaticMarkup(
        <DebitNotesCard notes={[note({ status: 'accepted' })]} clearing={clearing} />,
      ),
    ).not.toContain('<form');
  });

  it('offers only Void to finish a note being voided', () => {
    const html = renderToStaticMarkup(
      <DebitNotesCard
        notes={[
          note({
            status: 'paid',
            cleared: { at: '2026-11-25T06:00:00.000Z', reason: 'Stuck', refundId: null },
          }),
        ]}
        clearing={{ orderId: 'mto_01M4T000000000000000000001', action: vi.fn() }}
      />,
    );
    expect(html).toContain('Being voided by Ops: “Stuck”');
    expect(html).not.toContain('Issue the debit note now');
    expect(html).toContain('Void the increase');
  });

  it('shows a voided note’s reason and refund, and an issued-now note’s reason', () => {
    const html = renderToStaticMarkup(
      <DebitNotesCard
        notes={[
          note({
            status: 'voided',
            cleared: {
              at: '2026-11-25T06:00:00.000Z',
              reason: 'Buyer disputes it',
              refundId: 'rfd_9',
            },
          }),
          note({
            id: 'odn_01M4T000000000000000000002',
            status: 'issued',
            debitNote: { invoiceId: 'inv_1', number: 'DN/2627/000002' },
            cleared: { at: '2026-11-25T06:00:00.000Z', reason: 'Issued by hand', refundId: null },
          }),
        ]}
        clearing={{ orderId: 'mto_01M4T000000000000000000001', action: vi.fn() }}
      />,
    );
    expect(html).toContain('Voided, money back to the buyer');
    expect(html).toContain('Voided by Ops: “Buyer disputes it”');
    expect(html).toContain('rfd_9');
    expect(html).toContain('Issued by Ops: “Issued by hand”');
    expect(html).not.toContain('<form');
    expect(noticeText('debit_note_voided')).toMatch(/back to the buyer/);
    expect(noticeText('debit_note_issued')).toMatch(/issued/);
    expect(errorText('DEBIT_NOTE_NOT_ISSUED')).toMatch(/Void the increase instead/);
    expect(errorText('debit_clear_form')).toMatch(/3 to 500/);
  });
});
