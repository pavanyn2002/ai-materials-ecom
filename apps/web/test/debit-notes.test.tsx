// A seller's price increase on the buyer's order page (docs/design/gst-documents.md §3; FG-05):
// every state has its words in English, Hindi and Kannada; the buyer pays one proposed or being
// paid and declines only one proposed; open increases come first; and the panel as it renders,
// with nothing for a part without one, and its debit note's number once issued.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return { payDebitNote: action, declineDebitNote: action };
});

const { accountDebitNotes } = await import('../src/i18n/messages/account-debit-notes');
const { accountPayment } = await import('../src/i18n/messages/account-payment');
const { DOCUMENT_KEYS } = await import('../src/lib/account/payment');
const { canDecline, canPay, DEBIT_NOTE_ID, DEBIT_STATE_KEYS, shownNotes } =
  await import('../src/lib/account/debit-notes');
const { OrderDebitNotes } = await import('../src/components/account/order-debit-notes');
type Note = import('../src/lib/account/debit-notes').DebitNoteView;

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const CHECKOUT = `chk_${'C'.repeat(26)}`;
const ORDER = `mto_${'M'.repeat(26)}`;

const note = (over: Partial<Note> = {}): Note => ({
  id: `odn_${'A'.repeat(26)}`,
  orderId: ORDER,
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

describe('a price increase’s words and actions', () => {
  it('has words for every state, and the debit note among the documents, in each language', () => {
    for (const language of LANGUAGES) {
      for (const key of Object.values(DEBIT_STATE_KEYS)) {
        expect(accountDebitNotes[language][key], `${language} ${key}`).toBeTruthy();
      }
      expect(accountPayment[language].docDebitNote).toContain('{number}');
    }
    expect(DOCUMENT_KEYS['debit_note']).toBe('docDebitNote');
  });

  it('pays a proposed one or one being paid, and declines only a proposed one', () => {
    expect(canPay(note())).toBe(true);
    expect(canPay(note({ status: 'accepted' }))).toBe(true);
    expect(canDecline(note({ status: 'accepted' }))).toBe(false);
    for (const status of ['paid', 'issued', 'declined', 'withdrawn', 'lapsed'] as const) {
      expect(canPay(note({ status }))).toBe(false);
      expect(canDecline(note({ status }))).toBe(false);
    }
    expect(DEBIT_NOTE_ID.test(note().id)).toBe(true);
    expect(DEBIT_NOTE_ID.test('odn_short')).toBe(false);
  });

  it('shows the open ones first, then the rest newest first', () => {
    const old = note({ id: 'a', status: 'declined', proposedAt: '2026-10-10T00:00:00Z' });
    const newer = note({ id: 'b', status: 'withdrawn', proposedAt: '2026-10-12T00:00:00Z' });
    const open = note({ id: 'c', status: 'proposed', proposedAt: '2026-10-11T00:00:00Z' });
    expect(shownNotes({ debitNotes: [old, newer, open] }).map((n) => n.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(shownNotes(null)).toEqual([]);
  });
});

describe('the price-increase panel', () => {
  const render = (notes: Note[]) =>
    renderToStaticMarkup(
      <OrderDebitNotes checkoutId={CHECKOUT} orderId={ORDER} view={{ debitNotes: notes }} />,
    );

  it('shows a proposed increase with its reason, lines, amount, pay and decline', () => {
    const html = render([note()]);
    expect(html).toContain('Price increase');
    expect(html).toContain('Maker’s price list revised');
    expect(html).toContain('TMT bar 12 mm');
    expect(html).toContain('Pay the increase of');
    expect(html).toContain('590');
    expect(html).toContain('Decline the increase');
    expect(html).toContain(`value="${note().id}"`);
  });

  it('names the debit note once issued, with nothing left to do', () => {
    const html = render([
      note({ status: 'issued', debitNote: { invoiceId: 'inv_1', number: 'DN/2627/000001' } }),
    ]);
    expect(html).toContain('debit note DN/2627/000001');
    expect(html).not.toContain('Pay the increase of');
    expect(html).not.toContain('Decline the increase');
  });

  it('renders nothing for a part without an increase', () => {
    expect(render([])).toBe('');
  });
});
