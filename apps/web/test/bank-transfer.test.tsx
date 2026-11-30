// Large payments by bank transfer (bank-transfers.md §3, R2-22): when a payment may take one,
// what the funding page shows (paid so far, still due, when the account closes in IST), the UPI QR
// drawn on the server, and the guidance in plain words.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

const bt = await import('../src/lib/account/bank-transfer');
const { qrPath } = await import('../src/lib/account/qr');
const { TransferEnded, TransferPanel, UpiQr } =
  await import('../src/components/account/bank-transfer');
const { errorText } = await import('../src/lib/account/messages');
type FundingView = import('../src/lib/account/types').FundingView;

const ID = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;
const PRJ = ID('prj');
const PMS = ID('pms');
const QR = 'upi://pay?pa=brand.0000000001@mock&pn=Brand&am=125000.00&cu=INR';

const checkout = {
  kind: 'bank_transfer',
  accountNumber: '22233300000000001',
  ifsc: 'MOCK0000001',
  beneficiaryName: 'Brand Escrow (mock)',
  upiId: 'brand.0000000001@mock',
  upiQr: QR,
  amountPaise: '12500000',
  closesAt: '2026-10-22T11:00:00.000Z',
};

function funding(overrides: Partial<FundingView> = {}): FundingView {
  return {
    milestone: {
      id: PMS,
      contractId: ID('pct'),
      position: 1,
      title: 'Demolition',
      kind: 'work',
      amountPaise: '12000000',
      gstPaise: '0',
      taxablePaise: '12000000',
      feePaise: '423729',
      feeGstPaise: '76271',
      creditPaise: '0',
      dueOn: '2026-10-25',
      status: 'funding',
      proofPhotoIds: [],
      issue: null,
      completedAt: null,
      autoReleaseAt: null,
      releasedAt: null,
    },
    intentId: ID('pin'),
    checkout,
    method: 'bank_transfer',
    status: 'created',
    amountPaise: '12500000',
    paidPaise: '0',
    expiresAt: '2026-10-22T12:00:00.000Z',
    ...overrides,
  };
}

const view = (overrides: Partial<FundingView> = {}) => {
  const v = bt.transferView(funding(overrides));
  if (!v) throw new Error('expected a transfer view');
  return v;
};

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

describe('when a milestone may be paid by bank transfer', () => {
  it('offers it from the minimum the setting gives, and not a paisa below', () => {
    expect(bt.canPayByBankTransfer('10000000', 10_000_000)).toBe(true);
    expect(bt.canPayByBankTransfer(250_000_000n, 10_000_000)).toBe(true);
    expect(bt.canPayByBankTransfer('9999999', 10_000_000)).toBe(false);
    expect(bt.canPayByBankTransfer('0', 10_000_000)).toBe(false);
    expect(bt.canPayByBankTransfer('5000000', 5_000_000)).toBe(true);
  });

  it('offers nothing for an amount it cannot read', () => {
    expect(bt.canPayByBankTransfer('1e7', 0)).toBe(false);
    expect(bt.canPayByBankTransfer('one lakh', 0)).toBe(false);
  });

  it('asks core-api for a bank transfer only when the form does, else sends an empty body', () => {
    const form = (method?: string) => {
      const f = new FormData();
      if (method !== undefined) f.set('method', method);
      return f;
    };
    expect(bt.fundBody(form('bank_transfer'))).toEqual({ method: 'bank_transfer' });
    expect(bt.fundBody(form())).toEqual({});
    expect(bt.fundBody(form('checkout'))).toEqual({});
    expect(bt.fundBody(form('cash'))).toEqual({});
  });

  it('keeps the funding page under the project', () => {
    expect(bt.fundingPath(PRJ, PMS)).toBe(`/account/projects/${PRJ}/milestones/${PMS}/funding`);
  });
});

describe('the transfer view’s numbers', () => {
  it('asks for the whole amount before anything arrives', () => {
    const v = view();
    expect(v.state).toBe('waiting');
    expect(v.amountPaise).toBe(12_500_000n);
    expect(v.paidPaise).toBe(0n);
    expect(v.duePaise).toBe(12_500_000n);
    expect(v.details).toEqual({
      beneficiaryName: 'Brand Escrow (mock)',
      accountNumber: '22233300000000001',
      ifsc: 'MOCK0000001',
      upiId: 'brand.0000000001@mock',
      upiQr: QR,
    });
  });

  it('subtracts what has arrived from what is due', () => {
    const v = view({ paidPaise: '5000000' });
    expect(v.state).toBe('part_paid');
    expect(v.paidPaise).toBe(5_000_000n);
    expect(v.duePaise).toBe(7_500_000n);
  });

  it('never asks for less than nothing when more arrived', () => {
    const v = view({ paidPaise: '13000000' });
    expect(v.state).toBe('paid');
    expect(v.duePaise).toBe(0n);
  });

  it('reads a captured payment as paid and an expired one as closed', () => {
    expect(view({ status: 'captured', paidPaise: '12500000' }).state).toBe('paid');
    expect(view({ status: 'expired', paidPaise: '100' }).state).toBe('closed');
  });

  it('says when the account closes in India time, from the checkout or else the expiry', () => {
    const v = view();
    expect(v.closesAt).toBe('2026-10-22T11:00:00.000Z');
    expect(v.closesAtText).toMatch(/22 Oct.*4:30\s?pm/i);
    const { closesAt: _closesAt, ...withoutClose } = checkout;
    const fallback = view({ checkout: withoutClose });
    expect(fallback.closesAt).toBe('2026-10-22T12:00:00.000Z');
    expect(fallback.closesAtText).toMatch(/22 Oct.*5:30\s?pm/i);
  });

  it('shows no transfer for a checkout, or for details that are not well formed', () => {
    expect(bt.transferView(funding({ method: 'checkout' }))).toBeNull();
    expect(bt.transferView(funding({ checkout: { ...checkout, kind: 'mock' } }))).toBeNull();
    expect(bt.transferView(funding({ checkout: { ...checkout, ifsc: 'NOPE' } }))).toBeNull();
    const script = { ...checkout, upiQr: 'javascript:alert(1)' };
    expect(bt.transferView(funding({ checkout: script }))).toBeNull();
    expect(bt.transferView(funding({ amountPaise: 'lots' }))).toBeNull();
    expect(bt.transferView(funding({ paidPaise: '-1' }))).toBeNull();
  });

  it('gives the project home a transfer only while it waits for money', () => {
    expect(bt.openTransfer(undefined)).toBeNull();
    expect(bt.openTransfer(funding())?.state).toBe('waiting');
    expect(bt.openTransfer(funding({ paidPaise: '1' }))?.state).toBe('part_paid');
    expect(bt.openTransfer(funding({ status: 'captured' }))).toBeNull();
    expect(bt.openTransfer(funding({ status: 'expired' }))).toBeNull();
    expect(bt.openTransfer(funding({ method: 'checkout' }))).toBeNull();
  });
});

describe('the UPI QR', () => {
  it('is drawn as runs of dark modules, starting with the top-left finder', () => {
    const { size, d } = qrPath(QR);
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    expect(d.startsWith('M0 0h7v1h-7z')).toBe(true);
    expect(d).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
    expect(qrPath(QR)).toEqual({ size, d });
    expect(qrPath(`${QR}&tn=x`).d).not.toBe(d);
  });

  it('renders as an SVG image with its quiet zone, black on white', () => {
    const svg = html(<UpiQr payload={QR} label="UPI QR code" />);
    const { size } = qrPath(QR);
    expect(svg).toContain(`viewBox="-4 -4 ${size + 8} ${size + 8}"`);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="UPI QR code"');
    expect(svg).toContain('fill="#fff"');
    expect(svg).toMatch(/<path d="M0 0h7v1h-7z[^"]*" fill="#000"/);
  });
});

describe('the transfer panel', () => {
  it('leads with what is still to send, then what arrived and when the account closes', () => {
    const out = html(<TransferPanel view={view({ paidPaise: '5000000' })} />);
    expect(out).toMatch(/Send <span>₹75,000<\/span>/);
    expect(out).toMatch(/To pay<\/dt><dd>₹1,25,000/);
    expect(out).toMatch(/Received so far<\/dt><dd>₹50,000/);
    expect(out).toMatch(/Still to send<\/dt><dd>₹75,000/);
    expect(out).toMatch(/closes on <strong>22 Oct.*4:30\s?pm<\/strong> \(India time\)/i);
    expect(out).toContain('Your transfers so far are in; send the rest.');
  });

  it('gives the account, the IFSC and the UPI ID, each with a copy button, and the QR', () => {
    const out = html(<TransferPanel view={view()} />);
    for (const value of ['Brand Escrow (mock)', '22233300000000001', 'MOCK0000001']) {
      expect(out).toMatch(
        new RegExp(`data-slot="transfer-value"[^>]*>${value.replace(/[()]/g, '\\$&')}</span>`),
      );
    }
    expect(out).toContain('brand.0000000001@mock');
    expect(out).toContain('Copy the account number');
    expect(out).toContain('Copy the IFSC');
    expect(out).toContain('Copy the UPI ID');
    expect(out).toContain('By NEFT, RTGS or IMPS');
    expect(out).toContain('aria-label="UPI QR code to pay Brand Escrow (mock)"');
    expect(out).not.toContain('Your transfers so far are in');
  });

  it('says the rules in plain words', () => {
    const out = html(<TransferPanel view={view()} />);
    expect(out).toContain('Send exactly ₹1,25,000');
    expect(out).toContain('Send all of it in one transfer');
    expect(out).toContain('before the account closes');
    expect(out).toContain(
      'Anything you send over the amount goes back to the account it came from',
    );
    expect(out).toContain('There is no reference to type and nothing to upload.');
  });

  it('says a paid transfer is being confirmed, and a short one went back', () => {
    const href = `/account/projects/${PRJ}`;
    const paid = html(<TransferEnded view={view({ status: 'captured' })} projectHref={href} />);
    expect(paid).toContain('All ₹1,25,000 is in. We are confirming it');
    const closed = html(
      <TransferEnded view={view({ status: 'expired', paidPaise: '5000000' })} projectHref={href} />,
    );
    expect(closed).toMatch(/Any transfer that was short has gone back/);
    const empty = html(<TransferEnded view={view({ status: 'expired' })} projectHref={href} />);
    expect(empty).toContain('nothing was taken.');
    expect(closed).toContain(`href="${href}"`);
    expect(closed).toContain('Pay this milestone again');
  });
});

describe('messages', () => {
  it('says why a bank transfer was refused and when no payment is open', () => {
    expect(errorText('BANK_TRANSFER_BELOW_MIN', 'en')).toMatch(
      /below what bank transfers take.*checkout/,
    );
    expect(errorText('NOT_FUNDING', 'en')).toMatch(/no payment open/);
  });
});

describe('a deposit into bank escrow (bank-escrow.md, D25)', () => {
  const escrowCheckout = {
    kind: 'bank_escrow',
    bankName: 'Mock Escrow Bank',
    beneficiaryName: 'Brand Escrow Trustee A/c (mock)',
    accountNumber: '55544400000000001',
    ifsc: 'MESC0000001',
    reference: 'ESC0000000001',
    amountPaise: '12500000',
    closesAt: '2026-10-22T11:00:00.000Z',
  };
  const escrowView = (overrides: Partial<FundingView> = {}) =>
    bt.transferView(funding({ method: 'bank_escrow', checkout: escrowCheckout, ...overrides }));

  it('reads the escrow account and its reference, with no UPI', () => {
    const v = escrowView();
    expect(v).toMatchObject({ escrow: true, state: 'waiting', duePaise: 12_500_000n });
    expect(v?.details).toEqual({
      beneficiaryName: 'Brand Escrow Trustee A/c (mock)',
      accountNumber: '55544400000000001',
      ifsc: 'MESC0000001',
      bankName: 'Mock Escrow Bank',
      reference: 'ESC0000000001',
    });
    expect(
      bt.openTransfer(funding({ method: 'bank_escrow', checkout: escrowCheckout })),
    ).toMatchObject({ escrow: true });
  });

  it('shows nothing for escrow details that are not well formed', () => {
    expect(escrowView({ checkout: { ...escrowCheckout, reference: '<b>x</b>' } })).toBeNull();
    expect(escrowView({ checkout: { ...escrowCheckout, kind: 'bank_transfer' } })).toBeNull();
    expect(escrowView({ checkout: checkout })).toBeNull();
  });

  it('shows the bank, the account and the reference, and says the bank holds the money', () => {
    const v = escrowView()!;
    const page = html(<TransferPanel view={v} />);
    expect(page).toContain('Mock Escrow Bank');
    expect(page).toContain('ESC0000000001');
    expect(page).toContain('Into the escrow account');
    expect(page).toContain('held by the bank in this project’s escrow account');
    expect(page).not.toContain('By UPI');
    expect(page).not.toContain('<svg');
  });
});
