// A price increase after invoicing in Seller Hub (docs/design/gst-documents.md §3; FG-05): the
// form's reader, when one may be proposed or withdrawn, the panel's words and buttons, and the
// actions sending core-api exactly what was asked. The session and core-api are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ post: vi.fn(), org: 'org_0123456789ABCDEFGHJKMNPQRS' }));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireOwner: async () => ({ token: 't', org: { id: fake.org } }),
  coreApi: () => ({ POST: fake.post }),
}));

const { proposeDebitNote, withdrawDebitNote } = await import('../src/app/(hub)/debit-note-actions');
const { DebitNotesPanel } = await import('../src/components/debit-notes-panel');
const { debitNoteFrom, mayPropose, mayWithdraw } = await import('../src/lib/debit-notes');
const { ERRORS, NOTICES } = await import('../src/lib/messages');

const ID = 'mto_0123456789ABCDEFGHJKMNPQRS';
const NOTE = 'odn_0123456789ABCDEFGHJKMNPQRS';
const fields = (values: Record<string, string>, lineNos = ['1', '2']) => {
  const f = new FormData();
  for (const n of lineNos) f.append('lineNo', n);
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};
const note = (status: string, extra: object = {}) =>
  ({
    id: NOTE,
    orderId: ID,
    status,
    reason: 'Mill price revised',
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
    ...extra,
  }) as never;
const LINES = [
  { lineNo: 1, description: 'TMT bar 12 mm' },
  { lineNo: 2, description: 'Cement 50 kg', levies: [{}] },
];

beforeEach(() => fake.post.mockReset());

describe('the form', () => {
  it('reads a reason and the lines given a further value in rupees', () => {
    expect(debitNoteFrom(fields({ reason: ' Mill price revised ', 'more-1': '500' }))).toEqual({
      ok: true,
      value: { reason: 'Mill price revised', lines: [{ lineNo: 1, taxablePaise: '50000' }] },
    });
    expect(debitNoteFrom(fields({ reason: 'ab', 'more-1': '500' }))).toEqual({
      ok: false,
      error: 'debit_reason',
    });
    expect(debitNoteFrom(fields({ reason: 'Mill price revised' }))).toEqual({
      ok: false,
      error: 'debit_amount',
    });
    expect(debitNoteFrom(fields({ reason: 'Mill price revised', 'more-1': 'lots' }))).toEqual({
      ok: false,
      error: 'debit_amount',
    });
    expect(ERRORS.debit_amount).toBeDefined();
    expect(ERRORS.DEBIT_NOTE_OPEN).toBeDefined();
    expect(NOTICES.debit_proposed).toBeDefined();
  });

  it('is offered on a dispatched order without an open increase, and withdrawn before payment', () => {
    expect(mayPropose('dispatched', [])).toBe(true);
    expect(mayPropose('delivered', [])).toBe(false);
    expect(mayPropose('dispatched', [note('proposed')])).toBe(false);
    expect(mayPropose('dispatched', [note('declined')])).toBe(true);
    expect(mayWithdraw({ status: 'proposed' })).toBe(true);
    expect(mayWithdraw({ status: 'accepted' })).toBe(false);
  });
});

describe('the panel', () => {
  it('shows an issued increase with its debit note, and no form while one is open', () => {
    const html = renderToStaticMarkup(
      <DebitNotesPanel
        orderId={ID}
        orderStatus="dispatched"
        lines={LINES}
        notes={[note('issued', { debitNote: { invoiceId: 'inv_1', number: 'DN/2627/000001' } })]}
        isOwner
      />,
    );
    expect(html).toContain('Debit note issued: DN/2627/000001');
    expect(html).toContain('TMT bar 12 mm');
    // An issued one is closed, so the owner may raise the price again; a levied line is not offered.
    expect(html).toContain('name="more-1"');
    expect(html).not.toContain('name="more-2"');

    const open = renderToStaticMarkup(
      <DebitNotesPanel
        orderId={ID}
        orderStatus="dispatched"
        lines={LINES}
        notes={[note('proposed')]}
        isOwner
      />,
    );
    expect(open).toContain('Waiting for the buyer to pay it');
    expect(open).toContain('Withdraw');
    expect(open).not.toContain('Ask the buyer to pay it');
  });

  it('shows nothing to a member when there is nothing to show', () => {
    expect(
      renderToStaticMarkup(
        <DebitNotesPanel
          orderId={ID}
          orderStatus="dispatched"
          lines={LINES}
          notes={[]}
          isOwner={false}
        />,
      ),
    ).toBe('');
  });
});

describe('the actions', () => {
  it('sends the increase and comes back with a notice', async () => {
    fake.post.mockResolvedValue({ data: { debitNote: note('proposed') } });
    const form = fields({ orderId: ID, reason: 'Mill price revised', 'more-1': '500.50' });
    await expect(proposeDebitNote(form)).rejects.toThrow(
      `redirect /seller-orders/${ID}?notice=debit_proposed#price-increase`,
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/seller-orders/{id}/debit-notes', {
      params: { path: { orgId: fake.org, id: ID } },
      body: { reason: 'Mill price revised', lines: [{ lineNo: 1, taxablePaise: '50050' }] },
    });
  });

  it('never reaches core-api with a bad form, and passes on its refusal', async () => {
    await expect(proposeDebitNote(fields({ orderId: ID, reason: 'x' }))).rejects.toThrow(
      'error=debit_reason',
    );
    expect(fake.post).not.toHaveBeenCalled();
    fake.post.mockResolvedValue({ error: { error: { code: 'DEBIT_NOTE_INVALID_STATE' } } });
    const form = new FormData();
    form.set('orderId', ID);
    form.set('noteId', NOTE);
    await expect(withdrawDebitNote(form)).rejects.toThrow('error=DEBIT_NOTE_INVALID_STATE');
  });
});
