// R1-52 safeguards in the Vendor & Seller Network (docs/design/network.md I1, I5, I6, §3): PAN,
// findings and review notes sealed at rest; checks only on the signed-in subject, whose outcome is
// theirs; a returned party's payout account; and two people for every approval.
import { auditLog } from '@platform/db-kit';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BACKGROUND_NOTICE_VERSION, createNetworkService } from '../src/modules/network';
import { ORG_A, ORG_B, startHarness, type Harness } from './harness';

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

const at = (orgId: string) => ({ params: { path: { orgId } } });

const ADDRESS = {
  line1: '42 Indiranagar 100 Feet Road',
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560038',
} as const;

const VENDOR = {
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  pan: 'ABCPE1234F',
  gstClassification: 'registered',
  gstin: '29ABCPE1234F1Z5',
  suppliesMaterials: true,
  trades: ['tiling', 'civil'],
  servicePincodes: ['560038'],
  maxConcurrentJobs: 3,
  registeredAddress: ADDRESS,
} as const;

/** A firm: its PAN is the business's, so it says nothing about the person checked. */
const FIRM = {
  ...VENDOR,
  legalName: 'Kumar Tiling LLP',
  businessType: 'llp',
  pan: 'ABCFK1234L',
  gstin: '29ABCFK1234L1Z5',
} as const;

const SELLER = {
  kind: 'seller',
  legalName: 'Bharath Tiles Private Limited',
  businessType: 'private_limited',
  pan: 'AAACB1234C',
  gstClassification: 'registered',
  gstin: '29AAACB1234C1Z5',
  suppliesMaterials: false,
  registeredAddress: { ...ADDRESS, line1: '14 Old Madras Road' },
} as const;

const apply = (body: object = VENDOR) =>
  h.client('org-owner').PUT('/v1/orgs/{orgId}/network', { ...at(ORG_A), body: body as never });

const startCheck = (
  fullName = 'Ravi Kumar',
  id: { idType: string; idNumber: string } = { idType: 'pan', idNumber: VENDOR.pan },
) =>
  h.client('org-owner').POST('/v1/orgs/{orgId}/network/background-check', {
    ...at(ORG_A),
    body: {
      consent: true,
      noticeVersion: BACKGROUND_NOTICE_VERSION,
      subject: {
        fullName,
        dateOfBirth: '1988-04-12',
        address: '12 MG Road, Bengaluru 560001',
        ...id,
      } as never,
    },
  });

const submit = () => h.client('org-owner').POST('/v1/orgs/{orgId}/network/submit', at(ORG_A));

const decide = (
  decision: 'approve' | 'return' | 'reject' | 'suspend' | 'reinstate',
  { orgId = ORG_A, token = 'staff-ops', override }: Record<string, string | undefined> = {},
) =>
  h.client(token).POST('/admin/network/parties/{orgId}/decision', {
    ...at(orgId),
    body: {
      decision,
      note: 'References and site photos checked.',
      ...(override ? { panNameOverride: { reason: override } } : {}),
    } as never,
  });

const view = (token = 'org-owner') => h.client(token).GET('/v1/orgs/{orgId}/network', at(ORG_A));
const opsView = () => h.client('staff-ops').GET('/admin/network/parties/{orgId}', at(ORG_A));

const network = () =>
  createNetworkService({
    db: h.service.db,
    clock: h.clock,
    provider: h.verification,
    payouts: h.payouts,
    keys: h.crm,
  });

const openPayout = () =>
  h.client('org-owner').POST('/v1/orgs/{orgId}/network/payout-account', {
    ...at(ORG_A),
    body: {
      email: 'accounts@ravi.example',
      bank: { accountNumber: '000123456789', ifsc: 'HDFC0001234', holderName: 'Ravi Kumar' },
    },
  });

/** Applies, is checked clear, submitted, approved, and paid out through an active account. */
async function paidOutVendor() {
  expect((await apply()).response.status).toBe(200);
  expect((await startCheck()).response.status).toBe(201);
  await network().poll();
  expect((await submit()).response.status).toBe(200);
  expect((await decide('approve')).data?.party.status).toBe('verified');
  expect((await openPayout()).response.status).toBe(200);
  h.payouts.activate(ORG_A);
  await network().poll();
  expect(await network().eligibility(ORG_A)).toEqual({ eligible: true, reasons: [] });
}

const tables = async () =>
  (
    await h.service.db.execute<{ text: string }>(sql`
      select coalesce((select json_agg(p)::text from network_parties p), '')
        || coalesce((select json_agg(c)::text from background_checks c), '') as text`)
  ).rows[0]?.text ?? '';

describe('PAN, findings and review notes at rest (SVC-13)', () => {
  // An unregistered individual: no GSTIN, which would carry the PAN in the open (I4, K3).
  const INDIVIDUAL = {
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

  it('are sealed in the tables, shown to Ops opened, and the exact PAN still finds the party', async () => {
    await apply(INDIVIDUAL);
    await startCheck('An Adverse Person', { idType: 'pan', idNumber: INDIVIDUAL.pan });
    await network().poll();
    const checkId = (await opsView()).data?.checks[0]?.id ?? '';
    const note = 'Civil matter unrelated to work; references good.';
    const reviewed = await h.client('staff-ops').POST('/admin/network/checks/{checkId}/review', {
      params: { path: { checkId } },
      body: { outcome: 'cleared', note },
    });
    expect(reviewed.data?.reviewNote).toBe(note);

    const stored = await tables();
    expect(stored).toContain('v1.');
    expect(stored).not.toContain(INDIVIDUAL.pan);
    expect(stored).not.toMatch(/civil matter/i);

    const ops = (await opsView()).data;
    expect(ops?.party.panLast4).toBe('321K');
    expect(ops?.checks[0]).toMatchObject({
      findings: expect.stringMatching(/civil matter/),
      reviewNote: note,
    });

    const find = async (q: string) =>
      (
        await h.client('staff-ops').GET('/admin/network/parties', { params: { query: { q } } })
      ).data?.parties.map((p) => p.orgId);
    expect(await find('bcdps4321k')).toEqual([ORG_A]);
    expect(await find('BCDPS4321L')).toEqual([]);
  });
});

describe('background checks on the signed-in subject (SVC-16)', () => {
  it("bind a proprietor's check to the name the PAN is issued in", async () => {
    await apply();
    const neighbour = await startCheck('Mismatch Neighbour');
    expect(neighbour.error?.error.code).toBe('SUBJECT_MISMATCH');
    // Consent is recorded before the PAN is looked up (I1); the attempt stays, failed.
    expect((await view()).data?.latestCheck?.status).toBe('failed');
    const sent = await h.service.db.execute(
      sql`select 1 from background_checks where provider_ref is not null`,
    );
    expect(sent.rows).toHaveLength(0);
    expect((await startCheck()).response.status).toBe(201);
  });

  it("refuse a firm's subject whose PAN names someone else or a business", async () => {
    await apply(FIRM);
    const someoneElse = await startCheck('Mismatch Person', {
      idType: 'pan',
      idNumber: 'BCDPS4321K',
    });
    expect(someoneElse.error?.error.code).toBe('SUBJECT_MISMATCH');
    const business = await startCheck('Ravi Kumar', { idType: 'pan', idNumber: SELLER.pan });
    expect(business.error?.error.code).toBe('SUBJECT_MISMATCH');
    h.verification.down = true;
    expect(
      (await startCheck('Ravi Kumar', { idType: 'pan', idNumber: 'BCDPS4321K' })).error?.error.code,
    ).toBe('PROVIDER_UNAVAILABLE');
    h.verification.down = false;
    expect((await view()).data?.latestCheck?.status).toBe('failed');
    const own = await startCheck('Ravi Kumar', { idType: 'pan', idNumber: 'BCDPS4321K' });
    expect(own.response.status).toBe(201);
  });

  it('show the outcome only to the person checked; other members see that a check exists', async () => {
    await apply();
    await startCheck('An Adverse Person');
    await network().poll();

    const own = (await view()).data;
    expect(own?.latestCheck).toMatchObject({ status: 'adverse', validUntil: expect.any(String) });
    expect(own?.eligibility.reasons).toContain('background_check_adverse');

    const member = (await view('org-member')).data;
    expect(member?.latestCheck).toMatchObject({
      status: 'completed',
      reviewOutcome: null,
      validUntil: null,
    });
    expect(member?.eligibility.reasons).toEqual([
      'not_verified',
      'background_check',
      'payout_not_active',
    ]);
    expect(JSON.stringify(member)).not.toMatch(/adverse/);
  });
});

describe('a returned party with a payout account (SVC-17)', () => {
  it('cannot be approved or get work after its business identity changes, until re-onboarded', async () => {
    await paidOutVendor();
    expect((await decide('return')).data?.party.status).toBe('draft');
    const renamed = await apply({ ...VENDOR, legalName: 'Ravi Kumar Constructions' });
    expect(renamed.data?.party).toMatchObject({ status: 'draft', payoutStatus: 'outdated' });
    expect(renamed.data?.eligibility.reasons).toEqual(['not_verified', 'payout_outdated']);
    // Payments pays the old sub-merchant nothing new from now on.
    expect(h.payouts.outdated.has(ORG_A)).toBe(true);

    // Payments' status no longer overwrites it.
    expect(await network().poll()).toBe(0);
    expect((await submit()).data?.party.status).toBe('in_review');
    expect((await decide('approve')).error?.error).toMatchObject({
      code: 'NOT_ELIGIBLE',
      details: { reasons: ['payout_outdated'] },
    });

    // Opening it again replaces the sub-merchant: Payments closes the old one, onboards the new.
    expect((await openPayout()).data?.party.payoutStatus).toBe('created');
    expect(h.payouts.closed.map((old) => old.legalName)).toEqual(['Ravi Kumar']);
    expect(h.payouts.accounts.get(ORG_A)?.onboarding.legalName).toBe('Ravi Kumar Constructions');
    expect(h.payouts.outdated.has(ORG_A)).toBe(false);
    expect((await decide('approve')).data?.party.status).toBe('verified');
    h.payouts.activate(ORG_A);
    await network().poll();
    expect(await network().eligibility(ORG_A)).toEqual({ eligible: true, reasons: [] });

    const outdated = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'network.payout_account.outdated'));
    expect(outdated.map((a) => a.after)).toEqual([{ from: 'activated', fields: ['legalName'] }]);
  });

  it('tells Payments once it is back, when it was down at the save', async () => {
    await paidOutVendor();
    await decide('return');
    h.payouts.down = true;
    const renamed = await apply({ ...VENDOR, legalName: 'Ravi Kumar Constructions' });
    expect(renamed.data?.party.payoutStatus).toBe('outdated');
    expect(h.payouts.outdated.has(ORG_A)).toBe(false);
    // The jobs loop logs the failure and tries again.
    await expect(network().poll()).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });

    h.payouts.down = false;
    expect(await network().poll()).toBe(1);
    expect(h.payouts.outdated.has(ORG_A)).toBe(true);
    expect(await network().poll()).toBe(0);
  });

  it('keeps the payout account when only trades or areas change', async () => {
    await paidOutVendor();
    await decide('return');
    const widened = await apply({ ...VENDOR, trades: ['tiling', 'civil', 'painting'] });
    expect(widened.data?.party.payoutStatus).toBe('activated');
    expect((await openPayout()).error?.error.code).toBe('PAYOUT_EXISTS');
  });
});

describe('approvals take two people (SVC-8)', () => {
  const ops = () => h.client('staff-ops');

  it('refuse the staff member who created or submitted the application', async () => {
    await ops().PUT('/admin/network/parties/{orgId}', { ...at(ORG_B), body: SELLER });
    await ops().POST('/admin/network/parties/{orgId}/submit', at(ORG_B));
    expect((await decide('approve', { orgId: ORG_B })).error?.error.code).toBe('OWN_APPLICATION');
    const approved = await decide('approve', { orgId: ORG_B, token: 'staff-admin' });
    expect(approved.data?.party.status).toBe('verified');

    // A vendor's own application that an Ops member submitted for them.
    await apply();
    await startCheck();
    await network().poll();
    await h.client('staff-admin').POST('/admin/network/parties/{orgId}/submit', at(ORG_A));
    expect((await decide('approve', { token: 'staff-admin' })).error?.error.code).toBe(
      'OWN_APPLICATION',
    );
    expect((await decide('approve')).data?.party.status).toBe('verified');
  });

  it('need an audited override to approve a PAN whose name does not match', async () => {
    const mismatch = { ...SELLER, legalName: 'Mismatch Tiles Private Limited' };
    const saved = await ops().PUT('/admin/network/parties/{orgId}', {
      ...at(ORG_B),
      body: mismatch,
    });
    expect(saved.data?.party.panNameMatch).toBe(false);
    await ops().POST('/admin/network/parties/{orgId}/submit', at(ORG_B));
    const refused = await decide('approve', { orgId: ORG_B, token: 'staff-admin' });
    expect(refused.error?.error.code).toBe('PAN_NAME_MISMATCH');

    const reason = 'PAN carries the name before the 2024 change; MCA record seen.';
    const approved = await decide('approve', {
      orgId: ORG_B,
      token: 'staff-admin',
      override: reason,
    });
    expect(approved.data?.party.status).toBe('verified');
    const [overridden] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'network.party.pan_name_overridden'));
    expect(overridden).toMatchObject({
      actorId: 'usr_01M4T0000000000000000STAFF',
      aggregateId: ORG_B,
      after: { reason },
    });
  });
});

describe('the audit log (SVC-25)', () => {
  it("keeps a decision note's length, not its words, and masks the legal name", async () => {
    await apply();
    await startCheck();
    await submit();
    await decide('reject');
    const rows = await h.service.db
      .select()
      .from(auditLog)
      .where(sql`action like 'network.party.%'`);
    const changes = rows.filter((r) => r.action === 'network.party.status_changed');
    expect(changes.map((r) => r.after)).toEqual(
      expect.arrayContaining([
        { from: 'draft', to: 'in_review', noteLength: null },
        {
          from: 'in_review',
          to: 'rejected',
          noteLength: 'References and site photos checked.'.length,
        },
      ]),
    );
    expect(JSON.stringify(rows)).not.toContain('Ravi Kumar');
    expect(JSON.stringify(rows)).not.toContain('site photos');
  });
});
