// Customers' data requests in Ops (docs/design/data-rights.md §3, §4.1): the states and why one
// needs a person in words, the queue's rows, each part's progress, and what an erasure kept.
import { describe, expect, it } from 'vitest';
import {
  attentionText,
  canRetry,
  consentText,
  DATA_REQUEST_ID,
  DATA_REQUEST_VIEWS,
  dataRequestRow,
  heldLines,
  isDataRequestStatus,
  partProgress,
  type DataRequestPart,
  type OpsDataRequest,
} from '../src/lib/data-requests';
import { MODULES } from '../src/modules';

const request = (over: Partial<OpsDataRequest> = {}): OpsDataRequest => ({
  id: 'dsr_01M4T000000000000000000001',
  userId: 'usr_01M4T000000000000000000001',
  kind: 'erasure',
  status: 'needs_person',
  attention: 'blocked',
  blockers: [{ part: 'payments', kind: 'hold', ref: 'hold_1', reason: 'A payment is still held.' }],
  verifiedAt: '2026-10-24T06:00:00.000Z',
  consentId: null,
  noticeVersion: null,
  eraseAfter: '2026-10-31T06:00:00.000Z',
  readyAt: null,
  expiresAt: null,
  summary: null,
  completedAt: null,
  cancelledAt: null,
  closedBy: null,
  closeReason: null,
  nextRunAt: '2026-11-01T06:00:00.000Z',
  createdAt: '2026-10-24T06:00:00.000Z',
  updatedAt: '2026-10-31T06:00:00.000Z',
  ...over,
});

const part = (over: Partial<DataRequestPart> = {}): DataRequestPart => ({
  part: 'comms',
  position: 1,
  status: 'pending',
  attempts: 0,
  lastError: null,
  nextAttemptAt: null,
  doneAt: null,
  outcome: null,
  ...over,
});

describe('the data requests queue', () => {
  it('is in the navigation for those who may read it', () => {
    expect(MODULES.find((m) => m.key === 'data-requests')).toMatchObject({
      href: '/queues/data-requests',
      permission: 'privacy:requests:read',
    });
    expect(DATA_REQUEST_VIEWS[0]?.key).toBe('needs_person');
    expect(isDataRequestStatus('needs_person')).toBe(true);
    expect(isDataRequestStatus('deleted')).toBe(false);
    expect(DATA_REQUEST_ID.test('dsr_01M4T000000000000000000001')).toBe(true);
    expect(DATA_REQUEST_ID.test('dsr_1')).toBe(false);
  });

  it('says why each request needs a person', () => {
    expect(dataRequestRow(request())).toMatchObject({
      kind: 'Erasure',
      statusLabel: 'Needs a person',
      tone: 'warning',
      why: '1 open item',
    });
    expect(attentionText(request())).toContain('checked daily');
    expect(dataRequestRow(request({ attention: 'part_failed' })).why).toBe('A part kept failing');
    expect(attentionText(request({ attention: 'part_failed' }))).toContain('Fix the cause');
    expect(
      dataRequestRow(request({ kind: 'export', status: 'ready', attention: null })),
    ).toMatchObject({
      kind: 'Download',
      statusLabel: 'Ready to download',
      why: '',
    });
    expect(attentionText(request({ attention: null }))).toBe('');
    expect(canRetry(request())).toBe(true);
    expect(canRetry(request({ status: 'done', attention: null }))).toBe(false);
  });

  it('shows each part’s progress and what an erasure kept by law', () => {
    expect(partProgress(part())).toBe('Waiting');
    expect(
      partProgress(
        part({
          attempts: 3,
          lastError: 'COMMS_HTTP_503',
          nextAttemptAt: '2026-10-24T07:00:00.000Z',
        }),
      ),
    ).toMatch(/^Failed 3× \(COMMS_HTTP_503\); next try /);
    expect(partProgress(part({ attempts: 8, lastError: 'PART_FAILED' }))).toBe(
      'Failed 8× (PART_FAILED); stopped',
    );
    expect(partProgress(part({ status: 'done', doneAt: '2026-10-24T07:00:00.000Z' }))).toMatch(
      /^Done /,
    );
    const lines = heldLines(
      request({
        status: 'done',
        attention: null,
        summary: [
          {
            part: 'payments',
            deleted: {},
            detached: { invoices: 1 },
            held: [
              {
                dataClass: 'invoices',
                count: 2,
                reason: 'Tax records: 8 years',
                until: '2035-03-31T23:59:59.000Z',
              },
            ],
          },
        ],
      }),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^payments: 2 invoices until .+ — Tax records: 8 years$/);
  });
});

describe('the consent a request acts under (dpdp-loose-ends.md A3)', () => {
  it('names the account consent and the notice, the notice alone, or says it was not kept', () => {
    expect(
      consentText(
        request({ consentId: 'cns_01M4T000000000000000000001', noticeVersion: '2026-10-v1' }),
      ),
    ).toBe('Account consent cns_01M4T000000000000000000001, privacy notice 2026-10-v1');
    expect(consentText(request({ noticeVersion: '2026-10-v1' }))).toBe(
      'No consent record; privacy notice 2026-10-v1 in force',
    );
    expect(consentText(request())).toContain('Not recorded');
  });
});
