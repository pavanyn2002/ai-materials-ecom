// Erase my account (docs/design/data-rights.md §3, §7, §8): an erasure waits out its cooling-off
// and any open business, then erases part by part with Identity last, checking for open business
// again before Identity; a cancel or an Ops close made while the job works is never overwritten;
// every step is audited without personal data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';
import { erasures } from './privacy-fakes';
import { A, B, DAY, MINUTE, PHONE_A, privacyKit } from './privacy-kit';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const { confirmed, open, path, row, run, seedServices, trail, userOf } = privacyKit(() => h);

describe('erase my account', () => {
  it('can be cancelled in its cooling-off, and runs nothing before it ends', async () => {
    confirmed(A);
    const id = (await open(A, 'erasure')).data!.id;
    h.clock.advance(6 * DAY);
    await run();
    expect((await row(id)).status).toBe('cooling_off');
    expect(erasures).toEqual([]);
    expect(
      (await h.client(B).POST('/v1/me/data-requests/{id}/cancel', path(id))).response.status,
    ).toBe(404);
    const cancelled = await h.client(A).POST('/v1/me/data-requests/{id}/cancel', path(id));
    expect(cancelled.data).toMatchObject({ status: 'cancelled' });
    h.clock.advance(2 * DAY);
    await run();
    expect(erasures).toEqual([]);
    expect((await trail(id)).map((t) => t.action)).toEqual([
      'privacy.request.created',
      'privacy.request.cancelled',
    ]);
  });

  it('waits for open business, then erases part by part with Identity last', async () => {
    seedServices();
    const userId = userOf(A).userId;
    h.dataRights.services.payments.open.set(userId, [
      { kind: 'hold', ref: 'hold_1', reason: 'A payment of ₹1,180.00 is still held.' },
    ]);
    confirmed(A);
    const id = (await open(A, 'erasure')).data!.id;
    h.clock.advance(7 * DAY + MINUTE);
    await run();
    expect(await row(id)).toMatchObject({ status: 'needs_person', attention: 'blocked' });
    const mine = (await h.client(A).GET('/v1/me/data-requests')).data!.requests[0]!;
    expect(mine.waitingFor).toEqual(['A payment of ₹1,180.00 is still held.']);
    expect(erasures).toEqual([]);

    // The business closes; the daily check finds it clear and the erasure runs.
    h.dataRights.services.payments.open.clear();
    h.dataRights.services.comms.eraseDown = true;
    h.clock.advance(DAY + MINUTE);
    await run();
    // Comms is down: Identity waits behind it (I6).
    expect(erasures).toEqual([`payments:${userId}`]);
    h.dataRights.services.comms.eraseDown = false;
    h.clock.advance(5 * MINUTE);
    await run();
    expect(erasures).toEqual([`payments:${userId}`, `comms:${userId}`, `identity:${userId}`]);
    const done = await row(id);
    expect(done.status).toBe('done');
    expect(done.summary?.map((s) => s.part).slice(-3)).toEqual(['payments', 'comms', 'identity']);
    // B is untouched.
    expect(h.dataRights.services.identity.records.has(userOf(B).userId)).toBe(true);

    const actions = (await trail(id)).map((t) => t.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'privacy.request.created',
        'privacy.erasure.blocked',
        'privacy.erasure.started',
        'privacy.part.failed',
        'privacy.part.erased',
        'privacy.erasure.done',
      ]),
    );
    expect(actions.at(-1)).toBe('privacy.erasure.done');
    expect(JSON.stringify(await trail(id))).not.toContain(PHONE_A);
  });

  it('keeps a cancel made while the job checks for open business', async () => {
    const identityPart = h.dataRights.services.identity;
    const blockers = identityPart.blockers;
    confirmed(A);
    const id = (await open(A, 'erasure')).data!.id;
    // The person cancels while the job is between its claim and its write (the slow check).
    identityPart.blockers = async (userId) => {
      const cancelled = await h.client(A).POST('/v1/me/data-requests/{id}/cancel', path(id));
      expect(cancelled.data).toMatchObject({ status: 'cancelled' });
      return blockers(userId);
    };
    try {
      h.clock.advance(7 * DAY + MINUTE);
      await run();
    } finally {
      identityPart.blockers = blockers;
    }
    expect(await row(id)).toMatchObject({ status: 'cancelled', nextRunAt: null });
    h.clock.advance(DAY);
    await run();
    expect(erasures).toEqual([]);
    expect((await trail(id)).map((t) => t.action)).toEqual([
      'privacy.request.created',
      'privacy.request.cancelled',
    ]);
  });

  it('checks for open business again before Identity erases the account', async () => {
    seedServices();
    const userId = userOf(A).userId;
    confirmed(A);
    const id = (await open(A, 'erasure')).data!.id;
    h.dataRights.services.comms.eraseDown = true;
    h.clock.advance(7 * DAY + MINUTE);
    await run();
    expect(erasures).toEqual([`payments:${userId}`]);
    // Money is held for the person while Comms is down: Identity must not run.
    h.dataRights.services.comms.eraseDown = false;
    h.dataRights.services.payments.open.set(userId, [
      { kind: 'hold', ref: 'hold_2', reason: 'A payment of ₹500.00 is still held.' },
    ]);
    h.clock.advance(5 * MINUTE);
    await run();
    expect(erasures).toEqual([`payments:${userId}`, `comms:${userId}`]);
    expect(await row(id)).toMatchObject({ status: 'needs_person', attention: 'blocked' });
    // Half erased, it cannot be closed: it finishes once the business closes.
    const closed = await h.client('staff-privacy').POST('/admin/data-requests/{id}/reject', {
      ...path(id),
      body: { reason: 'Closing this request by hand.' },
    });
    expect(closed.error?.error.code).toBe('ERASURE_STARTED');
    // Once it closes, the daily check finishes the erasure with Identity.
    h.dataRights.services.payments.open.clear();
    h.clock.advance(DAY + MINUTE);
    await run();
    expect(erasures.at(-1)).toBe(`identity:${userId}`);
    expect((await row(id)).status).toBe('done');
  });

  it('is closed by Ops with a reason the person reads', async () => {
    const userId = userOf(A).userId;
    h.dataRights.services.identity.open.set(userId, [
      { kind: 'organisation', ref: 'org_1', reason: 'You own a business account.' },
    ]);
    confirmed(A);
    const id = (await open(A, 'erasure')).data!.id;
    h.clock.advance(7 * DAY + MINUTE);
    await run();
    const rejected = await h.client('staff-privacy').POST('/admin/data-requests/{id}/reject', {
      ...path(id),
      body: { reason: 'A court order requires us to keep this account for now.' },
    });
    expect(rejected.data).toMatchObject({ status: 'rejected' });
    const mine = (await h.client(A).GET('/v1/me/data-requests')).data!.requests[0]!;
    expect(mine).toMatchObject({
      status: 'rejected',
      closeReason: 'A court order requires us to keep this account for now.',
    });
    h.clock.advance(2 * DAY);
    await run();
    expect(erasures).toEqual([]);
    // A rejected request is closed: nothing more to retry.
    expect(
      (await h.client('staff-privacy').POST('/admin/data-requests/{id}/retry', path(id))).error
        ?.error.code,
    ).toBe('INVALID_TRANSITION');
  });
});
