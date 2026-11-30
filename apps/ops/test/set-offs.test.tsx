// Finance › Set-offs (docs/design/money-edges.md M2, §6; FG-12): every state has words and a tone,
// the status filter as Payments takes it, who may ask, approve or decline a write-off (two Finance
// people, never one's own), the write-off in words, and the preview as it renders for each.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SetOff } from '../src/lib/set-offs';
import type { SetOffRow } from '../src/app/(shell)/finance/set-offs/queue';

vi.mock('../src/app/(shell)/finance/set-offs/actions', () => ({
  requestSetOffWriteOff: vi.fn(),
  approveSetOffWriteOff: vi.fn(),
  rejectSetOffWriteOff: vi.fn(),
}));

const {
  SET_OFF_STATUS,
  STATUS_OPTIONS,
  statusFilter,
  WRITE_OFF_PERMISSION,
  writeOffFor,
  writeOffState,
} = await import('../src/lib/set-offs');
const { SetOffPreview, SetOffsQueue } = await import('../src/app/(shell)/finance/set-offs/queue');
const { MODULES } = await import('../src/modules');
const { errorText, noticeText } = await import('../src/lib/messages');

const money = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });

const setOff = (over: Partial<SetOff> = {}): SetOff => ({
  id: 'sof_01M4T000000000000000000001',
  payeeRef: 'org_01M4T000000000000000000001',
  payeeKind: 'seller',
  holdId: 'hold_01M4T000000000000000000001',
  refundId: 'rfd_01M4T000000000000000000001',
  sourceRef: 'prc_01M4T000000000000000000001',
  reason: 'Return refunded after payout',
  amount: money('100000'),
  recovered: money('40000'),
  writtenOff: money('0'),
  outstanding: money('60000'),
  status: 'open',
  writeOffRequestedBy: null,
  writeOffRequestedAt: null,
  writeOffNote: null,
  writtenOffBy: null,
  writtenOffAt: null,
  createdAt: '2026-11-20T06:00:00.000Z',
  ...over,
});

const row = (over: Partial<SetOffRow> = {}): SetOffRow => ({
  id: 'sof_01M4T000000000000000000001',
  status: 'open',
  statusLabel: 'Open: taken from payouts',
  tone: 'warning',
  payeeRef: 'org_01M4T000000000000000000001',
  payeeKind: 'seller',
  holdId: 'hold_01M4T000000000000000000001',
  refundId: 'rfd_01M4T000000000000000000001',
  reason: 'Return refunded after payout',
  amount: '₹1,000.00',
  recovered: '₹400.00',
  writtenOff: '₹0.00',
  outstanding: '₹600.00',
  writeOff: 'none',
  writeOffState: null,
  writeOffRequestedBy: null,
  writeOffNote: null,
  created: '20 Nov 2026',
  ...over,
});

const at = (iso: string) => `at ${iso.slice(0, 10)}`;

describe('set-offs (FG-12 M2)', () => {
  it('names every state and offers each, and every status, in the filter', () => {
    for (const status of Object.keys(SET_OFF_STATUS) as SetOff['status'][]) {
      expect(SET_OFF_STATUS[status].label).toBeTruthy();
      expect(STATUS_OPTIONS.map((o) => o.value)).toContain(status);
    }
    expect(STATUS_OPTIONS.at(-1)).toEqual({ value: 'all', label: 'Every status' });
  });

  it('reads the status filter: open by default, every status for all, a typo refused', () => {
    expect(statusFilter(undefined)).toBe('open');
    expect(statusFilter('  ')).toBe('open');
    expect(statusFilter('all')).toBeNull();
    expect(statusFilter('written_off')).toBe('written_off');
    expect(statusFilter('recovered')).toBe('recovered');
    expect(statusFilter('closed')).toBe('invalid');
  });

  it('lets one Finance person ask and another decide, never their own (SVC-8)', () => {
    expect(writeOffFor(setOff(), 'usr_a', true)).toBe('ask');
    expect(writeOffFor(setOff(), 'usr_a', false)).toBe('none');
    const asked = setOff({ writeOffRequestedBy: 'usr_a' });
    expect(writeOffFor(asked, 'usr_a', true)).toBe('own');
    expect(writeOffFor(asked, 'usr_b', true)).toBe('decide');
    expect(writeOffFor(asked, 'usr_b', false)).toBe('view');
    for (const status of ['recovered', 'written_off', 'cancelled'] as const) {
      expect(writeOffFor(setOff({ status, writeOffRequestedBy: 'usr_a' }), 'usr_b', true)).toBe(
        'none',
      );
    }
    expect(WRITE_OFF_PERMISSION).toBe('finance:set_off:write_off');
  });

  it('puts the write-off in words: waiting for a second person, done, or nothing', () => {
    expect(writeOffState(setOff(), at)).toBeNull();
    expect(
      writeOffState(
        setOff({ writeOffRequestedBy: 'usr_a', writeOffRequestedAt: '2026-11-21T06:00:00Z' }),
        at,
      ),
    ).toBe('Write-off asked by usr_a on at 2026-11-21, waiting for a second Finance person');
    expect(writeOffState(setOff({ writeOffRequestedBy: 'usr_a' }), at)).toBe(
      'Write-off asked by usr_a, waiting for a second Finance person',
    );
    expect(
      writeOffState(
        setOff({
          status: 'written_off',
          writtenOffBy: 'usr_b',
          writtenOffAt: '2026-11-22T06:00:00Z',
        }),
        at,
      ),
    ).toBe('Written off by usr_b on at 2026-11-22');
    expect(writeOffState(setOff({ status: 'written_off' }), at)).toBe('Written off by Finance');
    expect(writeOffState(setOff({ status: 'recovered' }), at)).toBeNull();
  });

  it('renders the preview with the amounts and the ask form for Finance', () => {
    const html = renderToStaticMarkup(<SetOffPreview row={row({ writeOff: 'ask' })} />);
    expect(html).toContain('Return refunded after payout');
    expect(html).toContain('/finance/holds/hold_01M4T000000000000000000001');
    expect(html).toContain('rfd_01M4T000000000000000000001');
    expect(html).toContain('₹600.00');
    expect(html).toContain('Ask to write off');
    expect(html).toContain('name="note"');
  });

  it('shows the asker the wait and a withdraw, another person the decision', () => {
    const own = renderToStaticMarkup(
      <SetOffPreview
        row={row({
          writeOff: 'own',
          writeOffRequestedBy: 'usr_a',
          writeOffState: 'Write-off asked by usr_a, waiting for a second Finance person',
        })}
      />,
    );
    expect(own).toContain('Waiting for a second Finance person');
    expect(own).toContain('Withdraw my request');
    expect(own).not.toContain('Approve and write off');
    const decide = renderToStaticMarkup(
      <SetOffPreview
        row={row({ writeOff: 'decide', writeOffRequestedBy: 'usr_a', writeOffNote: 'Closed' })}
      />,
    );
    expect(decide).toContain('Approve and write off');
    expect(decide).toContain('Decline');
    expect(decide).toContain('“Closed”');
    const view = renderToStaticMarkup(
      <SetOffPreview row={row({ writeOff: 'view', writeOffRequestedBy: 'usr_a' })} />,
    );
    expect(view).toContain('waiting for a second Finance person');
    expect(view).not.toContain('<form');
    const closed = renderToStaticMarkup(
      <SetOffPreview row={row({ status: 'recovered', statusLabel: 'Recovered' })} />,
    );
    expect(closed).toContain('Recovered');
    expect(closed).not.toContain('<form');
  });

  it('renders the queue, and an empty one', () => {
    expect(renderToStaticMarkup(<SetOffsQueue rows={[row()]} />)).toContain(
      'org_01M4T000000000000000000001',
    );
    expect(renderToStaticMarkup(<SetOffsQueue rows={[]} />)).toContain('No set-offs here');
  });

  it('is in Finance’s navigation, with its notices and refusals in words', () => {
    expect(MODULES.find((m) => m.href === '/finance/set-offs')).toMatchObject({
      section: 'Finance',
      permission: 'payments:hold:read',
    });
    expect(noticeText('set_off_write_off_requested')).toMatch(/Another Finance person/);
    expect(noticeText('set_off_written_off')).toMatch(/Written off/);
    expect(noticeText('set_off_write_off_rejected')).toMatch(/declined/);
    expect(errorText('WRITE_OFF_REQUESTED')).toMatch(/already asked/);
    expect(errorText('SET_OFF_CLOSED')).toMatch(/no longer open/);
    expect(errorText('MAKER_CHECKER')).toMatch(/someone else in Finance/);
  });
});
