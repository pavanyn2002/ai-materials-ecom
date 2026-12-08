// Sub-merchants (payments-ledger.md §11, ADR-0011): the PAN sealed and the request hash keyed
// (SVC-13); a payee whose details changed is paid nothing new, then replaced (SVC-17).
import { createHash, createHmac } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Logger } from '@platform/kernel/logger';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, holds, payouts, reconciliationBreaks } from '../src/db/schema';
import { SYSTEM } from '../src/holds/shared';
import { createSubMerchantService } from '../src/releases/submerchants';
import { runJobsOnce } from '../src/jobs';
import {
  createReconciliationService,
  PAYOUT_WAIT_HOURS,
} from '../src/reconciliation/reconciliation';
import { trialBalance } from '../src/ledger/journal';
import {
  activePayee,
  balance,
  eventTypes,
  fundedHold,
  kyc,
  releaseHold,
  VENDOR,
  WORKED,
} from './fixtures';
import { KEYS, startHarness, type Harness } from './harness';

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
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

/** JSON with its keys sorted, as the request hash takes it. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

const vendorNetwork = () => h.client('svc-vendor-network');
const onboard = (body: ReturnType<typeof kyc>) =>
  vendorNetwork().POST('/v1/sub-merchants', { body });
const markOutdated = (partyRef: string, token = 'svc-vendor-network') =>
  h.client(token).POST('/v1/sub-merchants/{partyRef}/outdated', {
    params: { path: { partyRef } },
  });
const replace = (
  partyRef: string,
  body: Omit<ReturnType<typeof kyc>, 'partyRef'>,
  token = 'svc-vendor-network',
) =>
  h.client(token).POST('/v1/sub-merchants/{partyRef}/replace', {
    params: { path: { partyRef } },
    body,
  });
const payoutRow = async (id: string) =>
  (await h.service.db.select().from(payouts).where(eq(payouts.id, id)))[0];
const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];
const transfersTo = (accountRef: string) =>
  [...h.provider.transfers.values()].filter((t) => t.linkedAccountRef === accountRef);
const withoutParty = ({ partyRef: _party, ...rest }: ReturnType<typeof kyc>) => rest;

/** The new details after a return to draft: a new legal name and a new bank account. */
const changed = () => ({
  ...withoutParty(kyc(VENDOR, 'registered')),
  legalName: 'Sharma Interiors LLP',
  bank: { accountNumber: '000999888777', ifsc: 'ICIC0001234', holderName: 'Sharma Interiors LLP' },
});

/** A released hold whose payout is still waiting: the aggregator refused the first transfer. */
async function waitingPayout() {
  h.provider.failNext('createTransfer');
  const { hold } = await fundedHold(h, 11_800_000n);
  const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
  const payout = released.data?.payouts[0];
  expect(payout).toMatchObject({ status: 'pending', attempts: 1 });
  return payout?.id as string;
}

describe('sub-merchant personal data (SVC-13)', () => {
  it('seals the PAN, keeps its last four digits, and keys the request hash', async () => {
    // Unregistered: a GSTIN carries its holder's PAN by law, and GSTINs are public.
    const body = kyc(VENDOR, 'unregistered');
    const created = await onboard(body);
    expect(created.data).toMatchObject({ panLast4: '234F', bankLast4: '6789' });
    expect(JSON.stringify(created.data)).not.toContain('ABCDE1234F');

    const [row] = (
      await h.service.db.execute<Record<string, unknown>>(sql`select * from sub_merchants`)
    ).rows;
    expect(JSON.stringify(row)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(row)).not.toContain('000123456789');
    expect(row).toMatchObject({ pan_last4: '234F', bank_last4: '6789' });
    expect(row?.pan_enc).toMatch(/^v1\./);
    // The KYC carries the full bank account: an unsalted hash of it could be guessed offline.
    const unsalted = createHash('sha256').update(canonical(body)).digest('hex');
    const keyed = createHmac('sha256', Buffer.from(KEYS.hmacKey, 'base64'))
      .update(canonical(body))
      .digest('hex');
    expect(row?.request_hash).not.toBe(unsalted);
    expect(row?.request_hash).toBe(keyed);

    // Replays still tell the same request from a changed one.
    expect((await onboard(body)).data?.id).toBe(created.data?.id);
    expect((await onboard({ ...body, legalName: 'Other' })).error?.error.code).toBe(
      'SUBMERCHANT_EXISTS',
    );
  });
});

describe('a demo on the mock aggregator (MOCK_AUTO_CONFIRM)', () => {
  it('activates an account as it is opened, and says so once', async () => {
    // The mock has no KYC desk: without the switch the account waits for a webhook only scripts send.
    const waiting = await onboard(kyc(VENDOR, 'registered'));
    expect(waiting.data?.status).toBe('created');
    await h.reset();

    const demo = createSubMerchantService({
      db: h.service.db,
      clock: h.clock,
      provider: h.provider,
      keys: KEYS,
      mockAutoConfirm: true,
    });
    const opened = await demo.onboard(kyc(VENDOR, 'registered'), SYSTEM);
    expect(opened.status).toBe('activated');
    expect(opened.activatedAt).not.toBeNull();
    // The same request again returns the account; Vendor Network is told once.
    expect((await demo.onboard(kyc(VENDOR, 'registered'), SYSTEM)).id).toBe(opened.id);
    const told = (await eventTypes(h)).filter((type) => type.includes('submerchant'));
    expect(told).toHaveLength(1);
  });

  it('has the mock announce an instructed payout as settled, only with the switch on', async () => {
    const { createMockConfirmer } = await import('../src/mock-confirms');
    const confirmer = (enabled: boolean) =>
      createMockConfirmer({
        db: h.service.db,
        clock: h.clock,
        provider: h.provider,
        webhooks: h.services.webhooks,
        enabled,
      });
    await activePayee(h, VENDOR);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    await runJobsOnce(h.services);
    const statuses = async () =>
      (await h.service.db.select({ status: payouts.status }).from(payouts)).map((p) => p.status);
    expect(await statuses()).toContain('instructed');
    expect(await confirmer(false).confirmInstructed()).toBe(0);
    expect(await statuses()).toContain('instructed');
    expect(await confirmer(true).confirmInstructed()).toBeGreaterThan(0);
    expect(await statuses()).not.toContain('instructed');
    // Said once: a second run finds nothing left to announce.
    expect(await confirmer(true).confirmInstructed()).toBe(0);
  });
});

describe('a payee whose details changed (SVC-17)', () => {
  it('is paid nothing new once Vendor Network says so, and its money stays held', async () => {
    const accountRef = await activePayee(h);
    const payoutId = await waitingPayout();
    const { hold } = await fundedHold(h, 11_800_000n);

    expect((await markOutdated(VENDOR, 'finance-1')).response.status).toBe(403);
    const marked = await markOutdated(VENDOR);
    expect(marked.data).toMatchObject({ partyRef: VENDOR, outdatedAt: expect.any(String) });
    expect((await markOutdated(VENDOR)).data?.outdatedAt).toBe(marked.data?.outdatedAt);

    const refused = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(refused.error?.error.code).toBe('SUBMERCHANT_OUTDATED');
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held' });
    const link = await h.client('svc-core-api').POST('/v1/payment-links', {
      body: { payeeRef: VENDOR, amountPaise: '500000', purposeRef: 'inv_1', description: 'Tiling' },
    });
    expect(link.error?.error.code).toBe('SUBMERCHANT_OUTDATED');

    // The payout released before the change waits: no transfer is asked for, no attempt counted.
    await runJobsOnce(h.services);
    await runJobsOnce(h.services);
    expect(await payoutRow(payoutId)).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastError: expect.stringMatching(/^SUBMERCHANT_OUTDATED/),
    });
    expect(transfersTo(accountRef)).toHaveLength(0);
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(10_560_000n);

    const missing = await markOutdated('org_01M4T0000000000000000NEW01');
    expect(missing.error?.error.code).toBe('NOT_FOUND');
  });

  it('is replaced with its new details: the old account is closed and never paid again', async () => {
    const oldRef = await activePayee(h);
    const payoutId = await waitingPayout();
    await markOutdated(VENDOR);

    const replaced = await replace(VENDOR, changed());
    expect(replaced.response.status).toBe(200);
    expect(replaced.data).toMatchObject({
      partyRef: VENDOR,
      status: 'created',
      bankLast4: '8777',
      outdatedAt: null,
    });
    const newRef = replaced.data?.providerAccountRef as string;
    expect(newRef).not.toBe(oldRef);
    expect(h.provider.closedAccounts.has(oldRef)).toBe(true);
    expect(h.provider.accounts.get(VENDOR)?.kyc.legalName).toBe('Sharma Interiors LLP');
    // A retried replacement returns the same account and opens nothing more.
    expect((await replace(VENDOR, changed())).data?.providerAccountRef).toBe(newRef);
    const read = await h.client('finance-1').GET('/v1/sub-merchants/{partyRef}', {
      params: { path: { partyRef: VENDOR } },
    });
    expect(read.data?.providerAccountRef).toBe(newRef);

    // A late webhook about the old account changes nothing that pays.
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: oldRef,
      status: 'activated',
    });
    await runJobsOnce(h.services);
    expect(await payoutRow(payoutId)).toMatchObject({ status: 'pending', attempts: 1 });

    // Once the aggregator activates the new account, the waiting payout goes there.
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: newRef,
      status: 'activated',
    });
    await runJobsOnce(h.services);
    expect(await payoutRow(payoutId)).toMatchObject({ status: 'instructed' });
    const { hold } = await fundedHold(h, 11_800_000n);
    const next = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(next.data?.payouts[0]).toMatchObject({ status: 'instructed' });
    expect(transfersTo(newRef)).toHaveLength(2);
    expect(transfersTo(oldRef)).toHaveLength(0);

    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'submerchant.replaced'));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain('000999888777');
  });

  it('keeps the account when the details are the same, and waits out an aggregator outage', async () => {
    const accountRef = await activePayee(h);
    await markOutdated(VENDOR);
    const same = await replace(VENDOR, withoutParty(kyc(VENDOR, 'registered')));
    expect(same.data).toMatchObject({ providerAccountRef: accountRef, outdatedAt: null });
    expect(h.provider.closedAccounts.size).toBe(0);

    expect((await replace(VENDOR, changed(), 'finance-1')).response.status).toBe(403);
    h.provider.failNext('closeSubMerchant');
    const down = await replace(VENDOR, changed());
    expect(down.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    // Nothing is paid to the old account meanwhile: the replacement marked it outdated first.
    const { hold } = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).error?.error.code).toBe(
      'SUBMERCHANT_OUTDATED',
    );
    const retried = await replace(VENDOR, changed());
    expect(retried.data?.providerAccountRef).not.toBe(accountRef);
    expect(h.provider.closedAccounts.has(accountRef)).toBe(true);
  });

  it('onboards a party that has no open account when asked to replace it', async () => {
    const created = await replace(VENDOR, changed());
    expect(created.data).toMatchObject({ partyRef: VENDOR, status: 'created', bankLast4: '8777' });
  });
});

describe('a payout that waits too long (SVC-17)', () => {
  const HOUR = 60 * 60_000;
  const runDay = (runDate: string) =>
    h.client('finance-1').POST('/v1/reconciliation/run', { body: { runDate } });
  const waitingBreaks = () =>
    h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'PAYOUT_WAITING'));

  it(`reaches Finance once it has waited ${PAYOUT_WAIT_HOURS} hours, as a break with an alert`, async () => {
    expect(PAYOUT_WAIT_HOURS).toBe(24);
    const accountRef = await activePayee(h);
    const payoutId = await waitingPayout();
    // The aggregator suspends the account: the payout now waits instead of failing.
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: accountRef,
      status: 'suspended',
    });
    await runJobsOnce(h.services);
    expect(await payoutRow(payoutId)).toMatchObject({ status: 'pending', attempts: 1 });

    h.clock.advance(PAYOUT_WAIT_HOURS * HOUR - 60_000);
    expect((await runDay('2026-10-13')).data?.breaksFound).toBe(0);
    h.clock.advance(60_000);
    const due = await runDay('2026-10-13');
    expect(due.data?.breaksFound).toBe(1);
    const [found] = await waitingBreaks();
    expect(found).toMatchObject({
      status: 'open',
      runId: due.data?.id,
      ledgerRef: payoutId,
      amountPaise: 10_560_000n,
      note: expect.stringMatching(/SUBMERCHANT_NOT_ACTIVE/),
    });
    expect(found?.holdId).toBeTruthy();
    // Finance hears of it (the break_found event emails Finance) once, not every day.
    expect((await runDay('2026-10-13')).data?.breaksFound).toBe(0);
    h.clock.advance(24 * HOUR);
    expect((await runDay('2026-10-14')).data?.breaksFound).toBe(0);
    const alerts = (await eventTypes(h)).filter(
      (t) => t === 'payments.reconciliation.break_found.v1',
    );
    expect(alerts).toHaveLength(1);
  });

  it('flags a payout waiting for its replaced payee, and logs the alarm line', async () => {
    await activePayee(h);
    const payoutId = await waitingPayout();
    await markOutdated(VENDOR);
    await replace(VENDOR, changed());
    h.clock.advance(PAYOUT_WAIT_HOURS * HOUR);
    const error = vi.fn();
    const logger = { error, warn: vi.fn(), info: vi.fn() } as unknown as Logger;
    const recon = createReconciliationService({
      db: h.service.db,
      clock: h.clock,
      provider: h.provider,
      logger,
    });
    expect((await recon.run('2026-10-13', SYSTEM)).breaksFound).toBe(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ payoutId, reason: 'SUBMERCHANT_NOT_ACTIVE' }),
      'payout waiting too long',
    );
    // A payout that moves again is not flagged: it settles once the new account is active.
    expect(await waitingBreaks()).toHaveLength(1);
  });
});
