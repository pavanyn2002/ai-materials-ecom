// Vendor & Seller Network over HTTP (docs/design/network.md §8): applications, consented background
// checks, Ops' decisions, the jobs, and who sees what.
import { newId } from '@platform/kernel';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BACKGROUND_NOTICE_VERSION,
  createNetworkService,
  REQUIRE_CARE_CONTACT,
} from '../src/modules/network';
import { configValues } from '../src/modules/settings';
import { ORG_A, ORG_B, ORG_C, startHarness, type Harness } from './harness';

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

const DAY_MS = 86_400_000;
const at = (orgId: string) => ({ params: { path: { orgId } } });

const VENDOR = {
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  pan: 'ABCPE1234F',
  gstClassification: 'registered',
  gstin: '29ABCPE1234F1Z5',
  suppliesMaterials: true,
  trades: ['tiling', 'civil'],
  servicePincodes: ['560038', '560008'],
  maxConcurrentJobs: 3,
  registeredAddress: {
    line1: '42 Indiranagar 100 Feet Road',
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560038',
  },
} as const;

const LABOUR_ONLY = {
  legalName: 'Suresh Plumbing Works',
  businessType: 'individual',
  pan: 'BCDPS4321K',
  gstClassification: 'unregistered',
  declaresTurnoverBelowThreshold: true,
  suppliesMaterials: false,
  trades: ['plumbing'],
  servicePincodes: ['560038'],
  maxConcurrentJobs: 2,
} as const;

const SELLER = {
  kind: 'seller',
  legalName: 'Bharath Tiles Private Limited',
  businessType: 'private_limited',
  pan: 'AAACB1234C',
  gstClassification: 'registered',
  gstin: '29AAACB1234C1Z5',
  suppliesMaterials: false,
  registeredAddress: {
    line1: '14 Old Madras Road',
    line2: 'Indiranagar',
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560016',
  },
} as const;

const apply = (body: object = VENDOR, token = 'org-owner', orgId = ORG_A) =>
  h.client(token).PUT('/v1/orgs/{orgId}/network', { ...at(orgId), body: body as never });

const startCheck = (fullName = 'Ravi Kumar', token = 'org-owner', idNumber = 'ABCPE1234F') =>
  h.client(token).POST('/v1/orgs/{orgId}/network/background-check', {
    ...at(ORG_A),
    body: {
      consent: true,
      noticeVersion: BACKGROUND_NOTICE_VERSION,
      subject: {
        fullName,
        dateOfBirth: '1988-04-12',
        address: '12 MG Road, Bengaluru 560001',
        idType: 'pan',
        idNumber,
      },
    },
  });

const submit = (token = 'org-owner') =>
  h.client(token).POST('/v1/orgs/{orgId}/network/submit', at(ORG_A));

const decide = (
  decision: 'approve' | 'return' | 'reject' | 'suspend' | 'reinstate',
  orgId = ORG_A,
  token = 'staff-ops',
) =>
  h.client(token).POST('/admin/network/parties/{orgId}/decision', {
    ...at(orgId),
    body: { decision, note: 'References and site photos checked.' },
  });

const opsView = (token = 'staff-ops', orgId = ORG_A) =>
  h.client(token).GET('/admin/network/parties/{orgId}', at(orgId));

const ownerView = () => h.client('org-owner').GET('/v1/orgs/{orgId}/network', at(ORG_A));

const network = () =>
  createNetworkService({
    db: h.service.db,
    clock: h.clock,
    provider: h.verification,
    payouts: h.payouts,
    keys: h.crm,
  });

/** Applies, consents, gets the result, submits and is approved. */
async function verifiedVendor(body: object = VENDOR, fullName = 'Ravi Kumar') {
  expect((await apply(body)).response.status).toBe(200);
  const { pan } = body as { pan: string };
  expect((await startCheck(fullName, 'org-owner', pan)).response.status).toBe(201);
  await network().poll();
  expect((await submit()).response.status).toBe(200);
  return decide('approve');
}

const BANK = { accountNumber: '000123456789', ifsc: 'HDFC0001234', holderName: 'Ravi Kumar' };

const openPayout = () =>
  h.client('org-owner').POST('/v1/orgs/{orgId}/network/payout-account', {
    ...at(ORG_A),
    body: { email: 'accounts@ravi.example', bank: BANK },
  });

describe('a vendor application', () => {
  it('goes from draft to verified once a consented check comes back clear', async () => {
    const saved = (await apply()).data;
    expect(saved?.party).toMatchObject({
      status: 'draft',
      kind: 'vendor',
      panLast4: '234F',
      panVerified: true,
      gstinVerified: true,
      gstStateCode: '29',
      trades: ['civil', 'tiling'],
    });
    expect(saved?.eligibility).toEqual({
      eligible: false,
      reasons: ['not_verified', 'background_check_missing', 'payout_not_active'],
    });

    expect((await submit()).error?.error).toMatchObject({
      code: 'APPLICATION_INCOMPLETE',
      details: { missing: ['backgroundCheck'] },
    });
    const noConsent = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/network/background-check', {
        ...at(ORG_A),
        body: { consent: false, noticeVersion: BACKGROUND_NOTICE_VERSION, subject: {} } as never,
      });
    expect(noConsent.response.status).toBe(400);

    const check = await startCheck();
    expect(check.data).toMatchObject({
      status: 'pending',
      noticeVersion: BACKGROUND_NOTICE_VERSION,
    });
    expect((await startCheck()).error?.error.code).toBe('CHECK_IN_PROGRESS');
    expect((await submit()).data?.party.status).toBe('in_review');
    expect((await decide('approve')).error?.error).toMatchObject({
      code: 'NOT_ELIGIBLE',
      details: { reasons: ['background_check_missing'] },
    });

    expect(await network().poll()).toBe(1);
    expect(await network().poll()).toBe(0);
    const approved = await decide('approve');
    expect(approved.data?.party).toMatchObject({
      status: 'verified',
      statusNote: expect.any(String),
    });
    const waitingForPayouts = { eligible: false, reasons: ['payout_not_active'] };
    expect(approved.data?.eligibility).toEqual(waitingForPayouts);
    expect(await network().eligibility(ORG_A)).toEqual(waitingForPayouts);

    const view = (await ownerView()).data;
    expect(view?.latestCheck).toMatchObject({ status: 'clear' });
    expect(view?.latestCheck).not.toHaveProperty('findings');
  });

  it('is audited with PAN and GSTIN masked', async () => {
    await apply();
    const rows = (
      await h.service.db.execute<{ after: Record<string, unknown> }>(
        sql`select after from audit_log where action = 'network.party.created'`,
      )
    ).rows;
    expect(rows[0]?.after).toMatchObject({
      pan: '[redacted]',
      gstin: '[redacted]',
      kind: 'vendor',
    });
  });

  it('verifies PAN and GSTIN at the source and saves nothing when they fail', async () => {
    expect(
      (await apply({ ...VENDOR, pan: 'ABCPE0000F', gstin: '29ABCPE0000F1Z5' })).error?.error.code,
    ).toBe('PAN_INVALID');
    expect(
      (await apply({ ...VENDOR, pan: 'ABCPE9999F', gstin: '29ABCPE9999F1Z5' })).error?.error.code,
    ).toBe('GSTIN_NOT_ACTIVE');
    h.verification.down = true;
    expect((await apply()).response.status).toBe(503);
    expect((await ownerView()).response.status).toBe(404);
  });

  it('keeps a check whose provider call failed as failed, so a new one can start', async () => {
    await apply();
    h.verification.down = true;
    expect((await startCheck()).error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    h.verification.down = false;
    expect((await ownerView()).data?.latestCheck?.status).toBe('failed');
    expect((await startCheck()).data?.status).toBe('pending');
  });
});

describe('Ops decisions', () => {
  it('follow the party state machine', async () => {
    await apply();
    expect((await decide('approve')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await decide('suspend')).error?.error.code).toBe('INVALID_TRANSITION');
    await startCheck();
    await submit();
    expect((await decide('reject')).data?.party.status).toBe('rejected');
    expect((await decide('reject')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await decide('reinstate')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await decide('return')).data?.party.status).toBe('draft');
    expect((await decide('approve', ORG_B)).error?.error.code).toBe('NOT_FOUND');
  });

  it('lock business details outside draft, but not trades, areas or capacity', async () => {
    await verifiedVendor();
    expect(
      (await apply({ ...VENDOR, pan: 'ABCPE1235F', gstin: '29ABCPE1235F1Z5' })).error?.error.code,
    ).toBe('PARTY_LOCKED');
    const widened = await apply({
      ...VENDOR,
      trades: ['tiling', 'civil', 'painting'],
      maxConcurrentJobs: 5,
    });
    expect(widened.data?.party).toMatchObject({
      status: 'verified',
      trades: ['civil', 'painting', 'tiling'],
      maxConcurrentJobs: 5,
    });
    expect((await decide('return')).data?.party.status).toBe('draft');
    expect(
      (await apply({ ...VENDOR, legalName: 'Ravi Kumar Constructions' })).data?.party.legalName,
    ).toBe('Ravi Kumar Constructions');
  });

  it('need a registered address in the GSTIN’s state to submit, changeable any time (C8)', async () => {
    const { registeredAddress: _address, ...withoutAddress } = VENDOR;
    expect((await apply(withoutAddress)).data?.party.registeredAddress).toBeNull();
    expect((await startCheck()).response.status).toBe(201);
    await network().poll();
    expect((await submit()).error?.error).toMatchObject({
      code: 'APPLICATION_INCOMPLETE',
      details: { missing: ['registeredAddress'] },
    });
    const elsewhere = await apply({
      ...VENDOR,
      registeredAddress: { ...VENDOR.registeredAddress, state: 'MH' },
    });
    expect(elsewhere.error?.error.code).toBe('APPLICATION_INVALID');
    expect((await apply(VENDOR)).data?.party.registeredAddress).toMatchObject({ state: 'KA' });
    expect((await submit()).data?.party.status).toBe('in_review');
    expect((await decide('approve')).data?.party.status).toBe('verified');
    // A move of premises is not a business detail: it changes while verified, and saving
    // without the address keeps the one on file.
    const moved = await apply({
      ...VENDOR,
      registeredAddress: { ...VENDOR.registeredAddress, line1: '7 CMH Road' },
    });
    expect(moved.data?.party).toMatchObject({
      status: 'verified',
      registeredAddress: { line1: '7 CMH Road' },
    });
    expect((await apply(withoutAddress)).data?.party.registeredAddress).toMatchObject({
      line1: '7 CMH Road',
    });
  });
});

describe('adverse findings', () => {
  it('block verification until Ops clears them, and only managers see them', async () => {
    await apply();
    await startCheck('An Adverse Person');
    await network().poll();
    await submit();
    expect((await decide('approve')).error?.error).toMatchObject({
      code: 'NOT_ELIGIBLE',
      details: { reasons: ['background_check_adverse'] },
    });

    const support = (await opsView('staff-support')).data?.checks[0];
    expect(support).toMatchObject({ status: 'adverse', findings: null });
    const ops = (await opsView()).data?.checks[0];
    expect(ops?.findings).toMatch(/civil matter/);

    const review = (outcome: 'cleared' | 'upheld', token = 'staff-ops') =>
      h.client(token).POST('/admin/network/checks/{checkId}/review', {
        params: { path: { checkId: ops?.id ?? '' } },
        body: { outcome, note: 'Civil matter unrelated to work; references good.' },
      });
    expect((await review('cleared', 'staff-support')).response.status).toBe(403);
    expect((await review('cleared')).data).toMatchObject({ reviewOutcome: 'cleared' });
    // The note may restate the finding, so it is shown with the findings only (I6).
    expect((await opsView('staff-support')).data?.checks[0]?.reviewNote).toBeNull();
    expect((await opsView()).data?.checks[0]?.reviewNote).toMatch(/Civil matter/);
    expect((await review('upheld')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await decide('approve')).data?.party.status).toBe('verified');

    // A clear re-check near expiry erases the old findings (I6).
    h.clock.set(new Date(h.clock.now().getTime() + 340 * DAY_MS));
    expect((await startCheck()).response.status).toBe(201);
    await network().poll();
    const checks = (await opsView()).data?.checks ?? [];
    expect(checks.map((c) => [c.status, c.findings])).toEqual([
      ['clear', null],
      ['adverse', null],
    ]);
  });

  it('on a re-check suspend a verified vendor at once', async () => {
    await verifiedVendor();
    expect((await startCheck()).error?.error.code).toBe('CHECK_NOT_DUE');
    h.clock.set(new Date(h.clock.now().getTime() + 340 * DAY_MS));
    await startCheck('An Adverse Person');
    expect(await network().poll()).toBe(1);
    const view = (await ownerView()).data;
    expect(view?.party).toMatchObject({
      status: 'suspended',
      statusNote: expect.stringMatching(/adverse/),
    });
    expect(view?.eligibility.reasons).toEqual([
      'not_verified',
      'background_check_adverse',
      'payout_not_active',
    ]);
  });
});

describe('the jobs', () => {
  it('suspend a verified vendor whose check has expired, once', async () => {
    await verifiedVendor();
    h.clock.set(new Date(h.clock.now().getTime() + 366 * DAY_MS));
    expect(await network().poll()).toBe(1);
    expect(await network().poll()).toBe(0);
    const view = (await ownerView()).data;
    expect(view?.party).toMatchObject({
      status: 'suspended',
      statusNote: expect.stringMatching(/expired/),
    });
    expect(view?.eligibility.reasons).toEqual([
      'not_verified',
      'background_check_expired',
      'payout_not_active',
    ]);
    expect((await decide('reinstate')).error?.error.code).toBe('NOT_ELIGIBLE');
    await startCheck();
    await network().poll();
    expect((await decide('reinstate')).data?.party.status).toBe('verified');
  });

  it('leave results the provider cannot give yet for the next run', async () => {
    await apply();
    await startCheck();
    h.verification.down = true;
    expect(await network().poll()).toBe(0);
    h.verification.down = false;
    expect(await network().poll()).toBe(1);
  });
});

describe('consent withdrawal (DPDP)', () => {
  it('ends every check and suspends a verified vendor', async () => {
    await verifiedVendor();
    const withdrawn = h
      .client('org-owner')
      .DELETE('/v1/orgs/{orgId}/network/background-check', at(ORG_A));
    const view = (await withdrawn).data;
    expect(view?.party.status).toBe('suspended');
    expect(view?.latestCheck?.status).toBe('withdrawn');
    expect(
      (await h.client('org-owner').DELETE('/v1/orgs/{orgId}/network/background-check', at(ORG_A)))
        .response.status,
    ).toBe(404);
    expect((await decide('reinstate')).error?.error).toMatchObject({
      code: 'NOT_ELIGIBLE',
      details: { reasons: ['background_check_missing'] },
    });
  });
});

describe('unregistered vendors', () => {
  it('are labour-only house-keeping vendors who re-declare turnover each year', async () => {
    expect((await apply({ ...LABOUR_ONLY, trades: ['civil'] })).error?.error.code).toBe(
      'APPLICATION_INVALID',
    );
    expect((await apply({ ...LABOUR_ONLY, suppliesMaterials: true })).error?.error).toMatchObject({
      code: 'APPLICATION_INVALID',
      details: { problems: [{ field: 'suppliesMaterials' }] },
    });
    await verifiedVendor(LABOUR_ONLY);
    await openPayout();
    h.payouts.activate(ORG_A);
    await network().poll();
    expect((await ownerView()).data?.party.turnoverDeclaredFy).toBe('2026-27');

    h.clock.set(new Date('2027-04-02T06:00:00.000Z'));
    expect(await network().eligibility(ORG_A)).toEqual({
      eligible: false,
      reasons: ['turnover_declaration_due'],
    });
    const undeclared = { ...LABOUR_ONLY, declaresTurnoverBelowThreshold: undefined };
    const above = { ...LABOUR_ONLY, declaresTurnoverBelowThreshold: false };
    expect((await apply(above)).error?.error.code).toBe('APPLICATION_INVALID');
    expect((await apply(undeclared)).data?.party.turnoverDeclaredFy).toBe('2026-27');
    expect((await apply(LABOUR_ONLY)).data?.eligibility).toEqual({ eligible: true, reasons: [] });
  });

  it('are refused at the database too', async () => {
    const insert = h.service.db.execute(sql`
      insert into network_parties (org_id, kind, status, legal_name, business_type, pan_enc,
        pan_hash, gst_classification, supplies_materials, trades, service_pincodes, created_by,
        created_at, updated_at)
      values (${ORG_B}, 'seller', 'draft', 'X', 'individual', 'v1.x', 'x', 'unregistered',
        false, '{}', '{}', 'test', now(), now())`);
    await expect(insert).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});

describe('anchor sellers onboarded by Ops (D16)', () => {
  it('need no background check, and their owner sees the application', async () => {
    const ops = h.client('staff-ops');
    const saved = await ops.PUT('/admin/network/parties/{orgId}', { ...at(ORG_B), body: SELLER });
    expect(saved.data?.party).toMatchObject({ kind: 'seller', status: 'draft' });
    expect(
      (await ops.POST('/admin/network/parties/{orgId}/submit', at(ORG_B))).data?.party.status,
    ).toBe('in_review');
    // Ops created and submitted it, so a second Ops member approves (SVC-8).
    expect((await decide('approve', ORG_B)).error?.error.code).toBe('OWN_APPLICATION');
    expect((await decide('approve', ORG_B, 'staff-admin')).data?.eligibility).toEqual({
      eligible: false,
      reasons: ['payout_not_active'],
    });

    const owner = h.client('seller-owner');
    expect((await owner.GET('/v1/orgs/{orgId}/network', at(ORG_B))).data?.party.status).toBe(
      'verified',
    );
    const list = await ops.GET('/admin/network/parties', { params: { query: { kind: 'seller' } } });
    expect(list.data?.parties.map((p) => p.orgId)).toEqual([ORG_B]);
    expect(
      (
        await ops.PUT('/admin/network/parties/{orgId}', {
          ...at(ORG_B),
          body: { ...SELLER, kind: 'vendor' },
        })
      ).error?.error.code,
    ).toBe('PARTY_KIND_MISMATCH');
    expect(
      (
        await ops.PUT('/admin/network/parties/{orgId}', {
          ...at(ORG_B),
          body: { ...SELLER, gstClassification: 'unregistered', gstin: undefined },
        })
      ).error?.error.code,
    ).toBe('APPLICATION_INVALID');
  });
});

describe('access', () => {
  it('is for vendor and seller organisations, scoped to the active one', async () => {
    expect((await apply(VENDOR, 'household-owner', ORG_C)).error?.error.code).toBe(
      'NETWORK_KIND_INVALID',
    );
    expect((await apply(VENDOR, 'org-member')).response.status).toBe(403);
    expect((await apply(VENDOR, 'org-owner', ORG_B)).response.status).toBe(403);
    await apply();
    expect(
      (await h.client('org-member').GET('/v1/orgs/{orgId}/network', at(ORG_A))).response.status,
    ).toBe(200);
    expect((await decide('reject', ORG_A, 'staff-support')).response.status).toBe(403);
    expect((await opsView('org-owner')).response.status).toBe(403);
    expect((await opsView('staff-ops', ORG_C)).response.status).toBe(404);
  });
});

describe('background checks', () => {
  const check = (token: string, orgId: string, noticeVersion = BACKGROUND_NOTICE_VERSION) =>
    h.client(token).POST('/v1/orgs/{orgId}/network/background-check', {
      ...at(orgId),
      body: {
        consent: true,
        noticeVersion,
        subject: {
          fullName: 'Ravi Kumar',
          dateOfBirth: '1988-04-12',
          address: '12 MG Road, Bengaluru 560001',
          idType: 'pan',
          idNumber: 'ABCPE1234F',
        },
      },
    });

  it('refuse a party that never applied, an outdated notice, sellers and unknown checks', async () => {
    expect((await check('org-owner', ORG_A)).error?.error.code).toBe('NOT_FOUND');
    await apply();
    expect((await check('org-owner', ORG_A, 'bgv-2020-01')).error?.error.code).toBe(
      'NOTICE_OUTDATED',
    );
    await h
      .client('staff-ops')
      .PUT('/admin/network/parties/{orgId}', { ...at(ORG_B), body: SELLER });
    expect((await check('seller-owner', ORG_B)).error?.error.code).toBe('CHECK_NOT_APPLICABLE');
    const unknown = await h.client('staff-ops').POST('/admin/network/checks/{checkId}/review', {
      params: { path: { checkId: `bgc_${'01M4T'.padEnd(24, '0')}ZZ` } },
      body: { outcome: 'cleared', note: 'No such check.' },
    });
    expect(unknown.error?.error.code).toBe('NOT_FOUND');
  });

  it('surface an unexpected provider error after polling, and recover', async () => {
    await apply();
    await startCheck();
    const original = h.verification.backgroundCheckResult;
    h.verification.backgroundCheckResult = async () => {
      throw new Error('provider bug');
    };
    try {
      await expect(network().poll()).rejects.toThrow('provider bug');
    } finally {
      h.verification.backgroundCheckResult = original;
    }
    expect(await network().poll()).toBe(1);
  });
});

describe('payout accounts', () => {
  it('open through Payments once verified, keeping only the last four digits (I7)', async () => {
    await apply();
    expect((await openPayout()).error?.error.code).toBe('PAYOUT_NOT_READY');
    await verifiedVendor();
    const opened = (await openPayout()).data;
    expect(opened?.party).toMatchObject({ payoutStatus: 'created', bankLast4: '6789' });
    expect(opened?.eligibility).toEqual({ eligible: false, reasons: ['payout_not_active'] });
    expect(h.payouts.accounts.get(ORG_A)?.onboarding).toMatchObject({
      partyRef: ORG_A,
      partyKind: 'vendor',
      businessType: 'proprietorship',
      legalName: 'Ravi Kumar',
      pan: 'ABCPE1234F',
      gstin: '29ABCPE1234F1Z5',
      gstClassification: 'registered',
      bank: BANK,
    });
    expect((await openPayout()).error?.error.code).toBe('PAYOUT_EXISTS');

    expect(await network().poll()).toBe(0);
    h.payouts.activate(ORG_A);
    expect(await network().poll()).toBe(1);
    expect(await network().poll()).toBe(0);
    expect(await network().eligibility(ORG_A)).toEqual({ eligible: true, reasons: [] });

    const stored = await h.service.db.execute<{ text: string }>(sql`
      select coalesce((select json_agg(p)::text from network_parties p), '')
        || coalesce((select json_agg(a)::text from audit_log a), '') as text`);
    expect(stored.rows[0]?.text).toContain('6789');
    expect(stored.rows[0]?.text).not.toMatch(/000123456789|HDFC0001234/);
  });

  it('stay closed when Payments is down or already holds other details', async () => {
    await verifiedVendor();
    h.payouts.down = true;
    expect((await openPayout()).error?.error.code).toBe('PAYMENTS_UNAVAILABLE');
    h.payouts.down = false;
    h.payouts.accounts.set(ORG_A, {
      status: 'activated',
      onboarding: {
        partyRef: ORG_A,
        partyKind: 'vendor',
        businessType: 'proprietorship',
        legalName: 'Someone Else',
        pan: 'ABCPE1234F',
        gstClassification: 'registered',
        email: 'other@example.com',
        bank: BANK,
      },
    });
    expect((await openPayout()).error?.error.code).toBe('SUBMERCHANT_EXISTS');
    expect((await ownerView()).data?.party.payoutStatus).toBe('none');
  });

  it('are refreshed while pending, and an outage waits for the next run', async () => {
    await verifiedVendor();
    await openPayout();
    h.payouts.down = true;
    await expect(network().poll()).rejects.toThrow('Payments is down');
    h.payouts.down = false;
    h.payouts.activate(ORG_A);
    expect(await network().poll()).toBe(1);
  });
});

describe('background check abuse and stuck checks', () => {
  it("keep a proprietor's check on the proprietor and cap checks a year", async () => {
    await apply();
    expect((await startCheck('A Neighbour', 'org-owner', 'ZZZPZ9876Z')).error?.error.code).toBe(
      'SUBJECT_MISMATCH',
    );
    const withdraw = () =>
      h.client('org-owner').DELETE('/v1/orgs/{orgId}/network/background-check', at(ORG_A));
    for (let i = 0; i < 3; i += 1) {
      expect((await startCheck()).response.status).toBe(201);
      await withdraw();
    }
    expect((await startCheck()).error?.error.code).toBe('CHECK_LIMIT');
    h.clock.set(new Date(h.clock.now().getTime() + 366 * DAY_MS));
    expect((await startCheck()).response.status).toBe(201);
  });

  it('fail a start that never reached the provider, and a check never answered', async () => {
    await apply();
    await startCheck();
    await h.service.db.execute(sql`update background_checks set status = 'requested'`);
    expect((await startCheck()).error?.error.code).toBe('CHECK_IN_PROGRESS');
    h.clock.set(new Date(h.clock.now().getTime() + 11 * 60_000));
    expect(await network().poll()).toBe(1);
    expect((await ownerView()).data?.latestCheck?.status).toBe('failed');

    const original = h.verification.backgroundCheckResult;
    h.verification.backgroundCheckResult = async () => ({ status: 'pending' });
    try {
      expect((await startCheck()).response.status).toBe(201);
      expect(await network().poll()).toBe(0);
      h.clock.set(new Date(h.clock.now().getTime() + 31 * DAY_MS));
      expect(await network().poll()).toBe(1);
    } finally {
      h.verification.backgroundCheckResult = original;
    }
    expect((await ownerView()).data?.latestCheck?.status).toBe('failed');
  });
});

describe('the registration Payments reads for an e-invoice (adaptability.md §4.4.1)', () => {
  const registration = (token = 'svc-payments', orgId = ORG_A) =>
    h.client(token).GET('/internal/network/orgs/{orgId}/registration', at(orgId));

  it('gives a registered party’s legal name, GSTIN and address in one line, to Payments only', async () => {
    const { registeredAddress: _address, ...withoutAddress } = VENDOR;
    expect((await registration()).data).toEqual({ registration: null });
    await apply(withoutAddress);
    expect((await registration()).data).toEqual({ registration: null });
    await apply(VENDOR);
    expect((await registration()).data).toEqual({
      registration: {
        legalName: 'Ravi Kumar',
        gstin: '29ABCPE1234F1Z5',
        address: '42 Indiranagar 100 Feet Road, Bengaluru, KA 560038',
      },
    });
    expect((await registration('org-owner')).response.status).toBe(403);
  });
});

describe('what a party discloses (consumer-protection-2026.md CP1-CP3)', () => {
  /** A value in force from a minute ago, as a second person's activation leaves it. */
  async function inForce(key: string, value: unknown) {
    const from = new Date(h.clock.now().getTime() - 60_000);
    await h.service.db.insert(configValues).values({
      id: newId('cfv'),
      key,
      scope: 'default',
      value,
      validFrom: from,
      status: 'active',
      approval: 'two',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
    await h.deps.settings.reload();
  }

  const WORKS_FROM = {
    line1: '3 Temple Street, Ulsoor',
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560008',
  } as const;

  it('stores the care contact and Udyam number, kept when left out and cleared with null', async () => {
    const saved = await apply({
      ...LABOUR_ONLY,
      carePhone: '+91 80 4000 1234',
      careEmail: 'Care@Suresh.example',
      udyamNumber: 'udyam-ka-01-0012345',
    });
    expect(saved.data?.party).toMatchObject({
      carePhone: '+91 80 4000 1234',
      careEmail: 'care@suresh.example',
      udyamNumber: 'UDYAM-KA-01-0012345',
    });
    expect((await apply(LABOUR_ONLY)).data?.party).toMatchObject({
      carePhone: '+91 80 4000 1234',
      udyamNumber: 'UDYAM-KA-01-0012345',
    });
    expect((await apply({ ...LABOUR_ONLY, careEmail: null })).data?.party.careEmail).toBeNull();
    expect((await apply({ ...LABOUR_ONLY, udyamNumber: 'UDYAM-KA-1-12345' })).response.status).toBe(
      400,
    );
    expect((await apply({ ...LABOUR_ONLY, carePhone: 'call us' })).response.status).toBe(400);
  });

  it('keeps an unregistered vendor’s working address (CP2), and submits without care as shipped', async () => {
    const saved = await apply({ ...LABOUR_ONLY, registeredAddress: WORKS_FROM });
    expect(saved.data?.party.registeredAddress).toMatchObject({ city: 'Bengaluru' });
    expect(await apply(LABOUR_ONLY)).toMatchObject({
      data: { party: { registeredAddress: { line1: '3 Temple Street, Ulsoor' } } },
    });
    expect((await startCheck('Ravi Kumar', 'org-owner', LABOUR_ONLY.pan)).response.status).toBe(
      201,
    );
    await network().poll();
    expect((await submit()).data?.party.status).toBe('in_review');
  });

  it('with network.disclosure.require_care_contact on, submits only with care and an address', async () => {
    await inForce(REQUIRE_CARE_CONTACT.key, true);
    expect((await apply(LABOUR_ONLY)).response.status).toBe(200);
    expect((await startCheck('Ravi Kumar', 'org-owner', LABOUR_ONLY.pan)).response.status).toBe(
      201,
    );
    await network().poll();
    expect((await submit()).error?.error).toMatchObject({
      code: 'APPLICATION_INCOMPLETE',
      details: { missing: ['careContact', 'registeredAddress'] },
    });
    await apply({ ...LABOUR_ONLY, careEmail: 'care@suresh.example' });
    expect((await submit()).error?.error).toMatchObject({
      details: { missing: ['registeredAddress'] },
    });
    await apply({ ...LABOUR_ONLY, registeredAddress: WORKS_FROM });
    expect((await submit()).data?.party.status).toBe('in_review');
    expect((await decide('approve')).data?.party.status).toBe('verified');
    // Not a business detail: the care contact changes while verified.
    const changed = await apply({ ...LABOUR_ONLY, carePhone: '9876543210' });
    expect(changed.data?.party).toMatchObject({ status: 'verified', carePhone: '9876543210' });
  });

  it('are refused at the database in the wrong format', async () => {
    await apply(LABOUR_ONLY);
    const update = h.service.db.execute(
      sql`update network_parties set udyam_number = 'UDYAM-12' where org_id = ${ORG_A}`,
    );
    await expect(update).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});
