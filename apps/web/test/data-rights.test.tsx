// Download my data and erase my account (docs/design/data-rights.md §3, §6): each request's state
// in plain words, the buttons each state offers, every consent recorded, and the Grievance Officer.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/privacy/actions', () => ({
  startDataRequest: async () => undefined,
  downloadExport: async () => undefined,
  cancelErasure: async () => undefined,
  confirmDataRequest: async () => undefined,
}));

const { confirmPath, consentRows, downloadState, erasureState, isConfirmKind, isRequestKind } =
  await import('../src/lib/account/data-rights');
const { DataRightsView } = await import('../src/components/account/data-rights-view');

type Request = Parameters<typeof downloadState>[0][number];

const request = (over: Partial<Request>): Request => ({
  id: 'dsr_01M4T000000000000000000001',
  kind: 'export',
  status: 'in_progress',
  createdAt: '2026-10-24T06:00:00.000Z',
  eraseAfter: null,
  readyAt: null,
  expiresAt: null,
  completedAt: null,
  cancelledAt: null,
  waitingFor: [],
  closeReason: null,
  ...over,
});

const GRIEVANCE = { name: 'Grievance Officer', email: 'grievance@brand.example' };

describe('the download', () => {
  it('offers a first download, then says it is being gathered', () => {
    expect(downloadState([], 'en')).toMatchObject({ canAsk: true, downloadId: null });
    expect(downloadState([request({})], 'en')).toEqual({
      text: 'We are gathering your data. This page shows the download when it is ready.',
      downloadId: null,
      canAsk: false,
    });
  });

  it('offers the zip until it expires, from the latest request', () => {
    const ready = request({
      id: 'dsr_01M4T000000000000000000002',
      status: 'ready',
      createdAt: '2026-10-25T06:00:00.000Z',
      expiresAt: '2026-11-01T06:00:00.000Z',
    });
    const old = request({ status: 'expired' });
    expect(downloadState([old, ready], 'en')).toEqual({
      text: 'Your download is ready until 1 Nov 2026.',
      downloadId: 'dsr_01M4T000000000000000000002',
      canAsk: true,
    });
    expect(downloadState([old], 'en').text).toContain('expired');
    expect(downloadState([request({ status: 'needs_person' })], 'en').canAsk).toBe(false);
  });
});

describe('the erasure', () => {
  it('shows the date and the way back during the cooling-off', () => {
    const state = erasureState(
      [request({ kind: 'erasure', status: 'cooling_off', eraseAfter: '2026-10-31T06:00:00.000Z' })],
      'en',
    );
    expect(state).toEqual({
      text: 'Your account will be erased on 31 Oct 2026. Until then you can change your mind.',
      waitingFor: [],
      cancelId: 'dsr_01M4T000000000000000000001',
      canAsk: false,
    });
  });

  it('lists the open business it waits for, and a closed request’s reason', () => {
    const blocked = erasureState(
      [
        request({
          kind: 'erasure',
          status: 'needs_person',
          waitingFor: ['A payment of ₹1,180.00 is still held.'],
        }),
      ],
      'en',
    );
    expect(blocked.waitingFor).toEqual(['A payment of ₹1,180.00 is still held.']);
    expect(blocked.text).toContain('once these are finished');
    const closed = erasureState(
      [request({ kind: 'erasure', status: 'rejected', closeReason: 'A court order applies.' })],
      'en',
    );
    expect(closed).toMatchObject({ canAsk: true, text: expect.stringContaining('A court order') });
    expect(erasureState([request({ kind: 'erasure', status: 'cancelled' })], 'en').canAsk).toBe(
      true,
    );
    expect(erasureState([request({ kind: 'erasure', status: 'done' })], 'en').text).toBe(
      'Your account was erased.',
    );
  });
});

describe('the consents and the page', () => {
  it('lists every consent with its notice version and dates', () => {
    expect(
      consentRows(
        [
          {
            purpose: 'account',
            granted: true,
            noticeVersion: '2026-10-v1',
            givenAt: '2026-10-16T06:00:00.000Z',
            withdrawnAt: null,
          },
          {
            purpose: 'marketing',
            granted: false,
            noticeVersion: '2026-10-v1',
            givenAt: '2026-10-16T06:00:00.000Z',
            withdrawnAt: '2026-10-17T06:00:00.000Z',
          },
        ],
        'en',
      ),
    ).toEqual([
      {
        purpose: 'account',
        label: 'Your account and its sign-in',
        state: 'Given on 16 Oct 2026 (notice 2026-10-v1)',
      },
      { purpose: 'marketing', label: 'Offers and news', state: 'Withdrawn on 17 Oct 2026' },
    ]);
  });

  it('offers download and erasure, the cancel while cooling off, and the Grievance Officer', () => {
    const fresh = renderToStaticMarkup(
      <DataRightsView
        download={downloadState([], 'en')}
        erasure={erasureState([], 'en')}
        consents={[]}
        grievance={GRIEVANCE}
      />,
    );
    expect(fresh).toContain('Download my data');
    expect(fresh).toContain('Erase my account');
    expect(fresh).toContain('name="kind" value="erasure"');
    expect(fresh).toContain('href="/support#grievance"');
    expect(fresh).toContain('mailto:grievance@brand.example');
    expect(fresh).toContain('href="/account/support/new"');

    const pending = renderToStaticMarkup(
      <DataRightsView
        download={downloadState(
          [request({ status: 'ready', expiresAt: '2026-11-01T06:00:00Z' })],
          'en',
        )}
        erasure={erasureState(
          [request({ kind: 'erasure', status: 'cooling_off', eraseAfter: '2026-10-31T06:00:00Z' })],
          'en',
        )}
        consents={[]}
        grievance={GRIEVANCE}
      />,
    );
    expect(pending).toContain('Download the zip');
    expect(pending).toContain('Keep my account');
    expect(pending).not.toContain('Erase my account');
  });

  it('builds the confirm link and refuses unknown kinds', () => {
    expect(confirmPath('erasure', 'otp_01M4T000000000000000000001', 'a***@example.com')).toBe(
      '/account/privacy/confirm?kind=erasure&challenge=otp_01M4T000000000000000000001&to=a***%40example.com',
    );
    expect(isRequestKind('export')).toBe(true);
    expect(isRequestKind('delete')).toBe(false);
    // A ready download confirmed again names its request (I3).
    expect(
      confirmPath(
        'download',
        'otp_01M4T000000000000000000001',
        '',
        'dsr_01M4T000000000000000000002',
      ),
    ).toBe(
      '/account/privacy/confirm?kind=download&challenge=otp_01M4T000000000000000000001&to=&request=dsr_01M4T000000000000000000002',
    );
    expect(isConfirmKind('download')).toBe(true);
    expect(isRequestKind('download')).toBe(false);
    expect(isConfirmKind('delete')).toBe(false);
  });
});
