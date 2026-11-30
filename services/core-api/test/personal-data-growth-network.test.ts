// The personal-data parts of growth, CRM, pricing, network and scheduling (data-rights.md §6,
// §8): each exports person A's rows and none of person B's, names its blockers, erases A as its
// file's header says while B's rows stay as they were, and a second erasure changes nothing more.
import {
  ERASED_TEXT,
  HOLD_REASONS,
  logsUntil,
  statutoryUntil,
} from '@platform/contracts/data-rights';
import { createSealer, keyedHash } from '@platform/db-kit';
import { asc, eq, inArray, or } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crmActivities, crmLeads, crmPersonalData } from '../src/modules/crm';
import {
  growthPersonalData,
  growthReferralCodes,
  growthReferrals,
  growthStyleProfiles,
  growthSupplierAttributions,
  growthSupplierInvites,
  REFERRAL_CODE,
} from '../src/modules/growth';
import {
  BACKGROUND_NOTICE_VERSION,
  backgroundChecks,
  networkParties,
  networkPersonalData,
  networkSiteSupervisors,
} from '../src/modules/network';
import {
  memberOwner,
  pricingPersonalData,
  pricingPromotions,
  pricingRateCards,
  pricingRates,
  pricingRedemptions,
} from '../src/modules/pricing';
import {
  schedulingBookings,
  schedulingPersonalData,
  schedulingResources,
} from '../src/modules/scheduling';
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

const A = 'usr_01M4T00000000000000000PSNA';
const B = 'usr_01M4T00000000000000000PSNB';
const C = 'usr_01M4T00000000000000000PSNC';
const DAY = 86_400_000;
const deps = () => ({ db: h.service.db, clock: h.clock });
const context = () => ({ requestId: 'dsr_01M4T00000000000000000REQ1', at: h.clock.now() });
const ids = (rows: Record<string, unknown>[] | undefined) =>
  (rows ?? []).map((r) => String(r.id)).sort();
const later = (ms: number) => new Date(h.clock.now().getTime() + ms);

describe('growth', () => {
  async function seed() {
    const db = h.service.db;
    const now = h.clock.now();
    await db.insert(growthReferralCodes).values([
      { id: 'rfc_A', code: 'AAAA2222', ownerKind: 'customer', ownerUserId: A, createdAt: now },
      { id: 'rfc_B', code: 'BBBB3333', ownerKind: 'customer', ownerUserId: B, createdAt: now },
      {
        id: 'rfc_ORG',
        code: 'CCCC4444',
        ownerKind: 'vendor',
        ownerUserId: A,
        ownerOrgId: ORG_A,
        createdAt: now,
      },
    ]);
    const referral = { kind: 'customer' as const, settingRefs: [], version: 1, updatedAt: now };
    await db.insert(growthReferrals).values([
      {
        ...referral,
        id: 'rfl_AC',
        codeId: 'rfc_A',
        referrerUserId: A,
        referredUserId: C,
        status: 'rewarded',
        qualifiedBy: 'mor_C1',
        referrerCouponId: 'prm_A',
        referredCouponId: 'prm_C',
        createdAt: now,
      },
      {
        ...referral,
        id: 'rfl_BA',
        codeId: 'rfc_B',
        referrerUserId: B,
        referredUserId: A,
        status: 'attributed',
        createdAt: later(1000),
      },
    ]);
    const profile = { quizTakenAt: now, learningSince: now, consentAt: now, updatedAt: now };
    await db.insert(growthStyleProfiles).values([
      { ...profile, userId: A, answers: [{ imageId: 'gsi_1', liked: true }] },
      { ...profile, userId: B, answers: [{ imageId: 'gsi_2', liked: false }] },
    ]);
    await db.insert(growthSupplierInvites).values({
      id: 'sin_1',
      sellerOrgId: ORG_C,
      kind: 'link',
      code: 'LINK2222',
      createdBy: 'usr_seller',
      createdAt: now,
    });
    await db.insert(growthSupplierAttributions).values([
      { id: 'sat_A', userId: A, sellerOrgId: ORG_C, inviteId: 'sin_1', createdAt: now },
      { id: 'sat_B', userId: B, sellerOrgId: ORG_C, inviteId: 'sin_1', createdAt: now },
    ]);
  }

  async function rowsOf(userId: string) {
    const db = h.service.db;
    return {
      codes: await db
        .select()
        .from(growthReferralCodes)
        .where(eq(growthReferralCodes.ownerUserId, userId)),
      referrals: await db
        .select()
        .from(growthReferrals)
        .where(
          or(
            eq(growthReferrals.referrerUserId, userId),
            eq(growthReferrals.referredUserId, userId),
          ),
        ),
      profiles: await db
        .select()
        .from(growthStyleProfiles)
        .where(eq(growthStyleProfiles.userId, userId)),
      attributions: await db
        .select()
        .from(growthSupplierAttributions)
        .where(eq(growthSupplierAttributions.userId, userId)),
    };
  }

  it('exports their side, retires a used code, deletes the profile, holds rewards', async () => {
    await seed();
    const part = growthPersonalData(deps());
    expect(part.name).toBe('core-api.growth');

    const exported = await part.export(A);
    expect(ids(exported.referral_codes)).toEqual(['rfc_A', 'rfc_ORG']);
    expect(exported.referrals).toEqual([
      expect.objectContaining({ id: 'rfl_AC', role: 'referrer', couponId: 'prm_A' }),
      expect.objectContaining({ id: 'rfl_BA', role: 'referred', couponId: null }),
    ]);
    expect(exported.style_profile).toEqual([expect.objectContaining({ userId: A })]);
    expect(ids(exported.supplier_invite)).toEqual(['sat_A']);
    const text = JSON.stringify(exported);
    for (const other of [B, C, 'rfc_B', 'sat_B', 'prm_C', 'mor_C1', 'gsi_2']) {
      expect(text).not.toContain(other);
    }
    expect(await part.blockers(A)).toEqual([]);

    const before = await rowsOf(B);
    const [rewarded] = await h.service.db
      .select()
      .from(growthReferrals)
      .where(eq(growthReferrals.id, 'rfl_AC'));
    const held = [
      {
        dataClass: 'rewarded referrals',
        count: 1,
        reason: HOLD_REASONS.tax,
        until: statutoryUntil(h.clock.now()).toISOString(),
      },
    ];
    expect(await part.erase(A, context())).toEqual({
      deleted: { 'style profiles': 1, 'supplier invite attributions': 1, 'referral codes': 0 },
      detached: { 'referral codes': 1 },
      held,
    });

    const after = await rowsOf(A);
    expect(after.profiles).toEqual([]);
    expect(after.attributions).toEqual([]);
    const own = after.codes.find((c) => c.id === 'rfc_A');
    expect(own?.code).not.toBe('AAAA2222');
    expect(own?.code).toMatch(REFERRAL_CODE);
    expect(after.codes.find((c) => c.id === 'rfc_ORG')?.code).toBe('CCCC4444');
    expect(after.referrals.find((r) => r.id === 'rfl_AC')).toEqual(rewarded);
    expect(await rowsOf(B)).toEqual(before);

    expect(await part.erase(A, context())).toEqual({
      deleted: { 'style profiles': 0, 'supplier invite attributions': 0, 'referral codes': 0 },
      detached: { 'referral codes': 0 },
      held,
    });
    expect((await rowsOf(A)).codes.find((c) => c.id === 'rfc_A')?.code).toBe(own?.code);
    expect(await rowsOf(B)).toEqual(before);
  });

  it('deletes a code no referral used', async () => {
    await h.service.db.insert(growthReferralCodes).values({
      id: 'rfc_A',
      code: 'AAAA2222',
      ownerKind: 'customer',
      ownerUserId: A,
      createdAt: h.clock.now(),
    });
    const outcome = await growthPersonalData(deps()).erase(A, context());
    expect(outcome.deleted['referral codes']).toBe(1);
    expect(outcome.held).toEqual([]);
    expect((await rowsOf(A)).codes).toEqual([]);
  });
});

describe('crm', () => {
  const sealer = () => createSealer(h.crm.dataKey);
  const STAFF = 'usr_01M4T0000000000000000STAFF';

  function lead(id: string, userId: string | null, phone: string, name: string) {
    const now = h.clock.now();
    return {
      id,
      status: 'qualified' as const,
      phoneHash: keyedHash(h.crm.hmacKey, phone),
      phoneEnc: sealer().seal(phone),
      name,
      emailEnc: sealer().seal(`${id}@example.com`),
      source: 'web_form' as const,
      channels: ['web_form' as const],
      city: 'Bengaluru',
      pincode: '560038',
      attribution: { utm_source: 'google' },
      qualification: {
        budgetBand: '3l_7l' as const,
        timeline: 'within_3m' as const,
        propertyType: 'apartment' as const,
        services: ['kitchen'],
        brief: `Brief for ${name}`,
      },
      assignedTo: STAFF,
      userId,
      firstResponseDueAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  function activity(id: string, leadId: string, kind: 'form' | 'assignment' | 'note') {
    return {
      id,
      leadId,
      kind,
      summary: kind === 'assignment' ? STAFF : `Words ${id}`,
      actor: kind === 'form' ? 'customer' : 'system',
      at: later(Number(id.slice(-1)) * 1000),
    };
  }

  async function seed() {
    await h.service.db
      .insert(crmLeads)
      .values([
        lead('led_A', A, '+919900000001', 'Asha'),
        lead('led_B', B, '+919900000002', 'Bharat'),
        lead('led_C', null, '+919900000003', 'Chitra'),
      ]);
    await h.service.db
      .insert(crmActivities)
      .values([
        activity('act_A1', 'led_A', 'form'),
        activity('act_A2', 'led_A', 'assignment'),
        activity('act_A3', 'led_A', 'note'),
        activity('act_B4', 'led_B', 'form'),
        activity('act_C5', 'led_C', 'note'),
      ]);
  }

  const others = async () => ({
    leads: await h.service.db
      .select()
      .from(crmLeads)
      .where(inArray(crmLeads.id, ['led_B', 'led_C']))
      .orderBy(asc(crmLeads.id)),
    activities: await h.service.db
      .select()
      .from(crmActivities)
      .where(inArray(crmActivities.leadId, ['led_B', 'led_C']))
      .orderBy(asc(crmActivities.id)),
  });

  it('exports their leads opened, then detaches the contact and written words', async () => {
    await seed();
    const part = crmPersonalData({ ...deps(), sealer: sealer() });
    expect(part.name).toBe('core-api.crm');

    const exported = await part.export(A);
    expect(exported.leads).toEqual([
      expect.objectContaining({
        id: 'led_A',
        phone: '+919900000001',
        email: 'led_A@example.com',
        name: 'Asha',
      }),
    ]);
    for (const hidden of ['phoneHash', 'phoneEnc', 'emailEnc', 'assignedTo']) {
      expect(exported.leads?.[0]).not.toHaveProperty(hidden);
    }
    expect(ids(exported.lead_activities)).toEqual(['act_A1', 'act_A2', 'act_A3']);
    const text = JSON.stringify(exported);
    for (const other of ['led_B', 'led_C', '+919900000002', 'Bharat', 'act_B4', B]) {
      expect(text).not.toContain(other);
    }
    expect(await part.blockers(A)).toEqual([]);

    const before = await others();
    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { leads: 1, 'lead activities': 2 },
      held: [],
    });
    const [erased] = await h.service.db.select().from(crmLeads).where(eq(crmLeads.id, 'led_A'));
    expect(erased).toMatchObject({
      phoneHash: 'erased:led_A',
      name: null,
      emailEnc: null,
      city: null,
      pincode: null,
      attribution: null,
      status: 'qualified',
      userId: A,
      version: 2,
    });
    expect(sealer().open(erased!.phoneEnc)).toBe(ERASED_TEXT);
    expect(erased?.qualification).toMatchObject({ budgetBand: '3l_7l', brief: ERASED_TEXT });
    const timeline = await h.service.db
      .select()
      .from(crmActivities)
      .where(eq(crmActivities.leadId, 'led_A'));
    expect(Object.fromEntries(timeline.map((a) => [a.id, a.summary]))).toEqual({
      act_A1: ERASED_TEXT,
      act_A2: STAFF,
      act_A3: ERASED_TEXT,
    });
    expect(await others()).toEqual(before);

    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { leads: 0, 'lead activities': 0 },
      held: [],
    });
    expect(await others()).toEqual(before);
  });
});

describe('pricing', () => {
  type PromotionRow = typeof pricingPromotions.$inferInsert;

  function promotion(id: string, over: Partial<PromotionRow>): PromotionRow {
    const now = h.clock.now();
    return {
      id,
      name: 'Festive offer',
      kind: 'automatic',
      code: null,
      benefitKind: 'amount',
      benefitPaise: 25_000n,
      minGoodsPaise: 0n,
      scope: {},
      startsAt: now,
      endsAt: later(30 * DAY),
      budgetPaise: 1_000_000n,
      perCustomer: 1,
      status: 'active',
      version: 1,
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
      ...over,
    };
  }

  function card(id: string, ownerKind: 'member' | 'org', ownerId: string, createdBy: string) {
    const now = h.clock.now();
    return {
      id,
      ownerKind,
      ownerId,
      name: `Rates of ${createdBy}`,
      status: 'active' as const,
      createdBy,
      createdAt: now,
      updatedAt: now,
    };
  }

  async function seed() {
    const db = h.service.db;
    const now = h.clock.now();
    const reward = { kind: 'coupon' as const, totalUses: 1, budgetPaise: 25_000n };
    await db
      .insert(pricingPromotions)
      .values([
        promotion('prm_P', { uses: 2, spentPaise: 50_000n }),
        promotion('prm_A1', { ...reward, code: 'RWDA1111', ownerRef: A }),
        promotion('prm_A2', { ...reward, code: 'RWDA2222', ownerRef: A, uses: 1 }),
        promotion('prm_B1', { ...reward, code: 'RWDB1111', ownerRef: B }),
      ]);
    const redemption = (id: string, promotionId: string, customerId: string) => ({
      id,
      promotionId,
      customerId,
      checkoutId: `chk_${customerId}`,
      amountPaise: 25_000n,
      status: 'confirmed' as const,
      createdAt: now,
      updatedAt: now,
    });
    await db
      .insert(pricingRedemptions)
      .values([
        redemption('rdm_A', 'prm_P', A),
        redemption('rdm_A2', 'prm_A2', A),
        redemption('rdm_B', 'prm_P', B),
      ]);
    await db
      .insert(pricingRateCards)
      .values([
        card('rtc_A', 'member', memberOwner(ORG_A, A).id, A),
        card('rtc_B', 'member', memberOwner(ORG_A, B).id, B),
        card('rtc_ORG', 'org', ORG_A, A),
      ]);
    const rate = { workItemId: 'wki_1', ratePaise: 5_000n, effectiveFrom: now, createdAt: now };
    await db.insert(pricingRates).values([
      { ...rate, id: 'rte_A', cardId: 'rtc_A', createdBy: A },
      { ...rate, id: 'rte_B', cardId: 'rtc_B', createdBy: B },
    ]);
  }

  // Redemptions and rates never change; nor do the used coupon and everyone else's rows.
  const kept = async () => ({
    promotions: await h.service.db
      .select()
      .from(pricingPromotions)
      .where(inArray(pricingPromotions.id, ['prm_P', 'prm_A2', 'prm_B1']))
      .orderBy(asc(pricingPromotions.id)),
    redemptions: await h.service.db
      .select()
      .from(pricingRedemptions)
      .orderBy(asc(pricingRedemptions.id)),
    cards: await h.service.db
      .select()
      .from(pricingRateCards)
      .where(inArray(pricingRateCards.id, ['rtc_B', 'rtc_ORG']))
      .orderBy(asc(pricingRateCards.id)),
    rates: await h.service.db.select().from(pricingRates).orderBy(asc(pricingRates.id)),
  });

  it('holds redemptions, ends unused reward coupons and archives their own cards', async () => {
    await seed();
    const part = pricingPersonalData(deps());
    expect(part.name).toBe('core-api.pricing');

    const exported = await part.export(A);
    expect(ids(exported.redemptions)).toEqual(['rdm_A', 'rdm_A2']);
    expect(ids(exported.reward_coupons)).toEqual(['prm_A1', 'prm_A2']);
    expect(ids(exported.rate_cards)).toEqual(['rtc_A']);
    expect(ids(exported.rate_card_rates)).toEqual(['rte_A']);
    const text = JSON.stringify(exported);
    for (const other of ['rdm_B', 'prm_B1', 'rtc_B', 'rtc_ORG', 'rte_B', B]) {
      expect(text).not.toContain(other);
    }
    expect(await part.blockers(A)).toEqual([]);

    const before = await kept();
    const held = [
      {
        dataClass: 'promotion redemptions',
        count: 2,
        reason: HOLD_REASONS.tax,
        until: statutoryUntil(h.clock.now()).toISOString(),
      },
    ];
    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'reward coupons': 1, 'rate cards': 1 },
      held,
    });
    const [unused] = await h.service.db
      .select()
      .from(pricingPromotions)
      .where(eq(pricingPromotions.id, 'prm_A1'));
    expect(unused).toMatchObject({ status: 'ended', version: 2, budgetPaise: 25_000n, uses: 0 });
    const [own] = await h.service.db
      .select()
      .from(pricingRateCards)
      .where(eq(pricingRateCards.id, 'rtc_A'));
    expect(own).toMatchObject({ status: 'archived', name: ERASED_TEXT });
    expect(await kept()).toEqual(before);

    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'reward coupons': 0, 'rate cards': 0 },
      held,
    });
    expect(await kept()).toEqual(before);
  });
});

describe('network', () => {
  const sealer = () => createSealer(h.crm.dataKey);

  async function party(orgId: string) {
    const now = h.clock.now();
    await h.service.db.insert(networkParties).values({
      orgId,
      kind: 'vendor',
      status: 'verified',
      legalName: `Business ${orgId}`,
      businessType: 'proprietorship',
      panEnc: sealer().seal('ABCPE1234F'),
      panHash: keyedHash(h.crm.hmacKey, 'ABCPE1234F'),
      gstClassification: 'registered',
      gstin: '29ABCPE1234F1Z5',
      suppliesMaterials: true,
      trades: ['tiling'],
      servicePincodes: ['560038'],
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
  }

  function check(id: string, orgId: string, subjectUserId: string, scope: 'party' | 'member') {
    const now = h.clock.now();
    return {
      id,
      orgId,
      subjectUserId,
      scope,
      noticeVersion: BACKGROUND_NOTICE_VERSION,
      consentedAt: now,
      provider: 'mock',
      providerRef: `mock_ref_${id}`,
      status: 'clear' as const,
      findingsEnc: sealer().seal(`Findings of ${id}`),
      completedAt: now,
      validUntil: later(300 * DAY),
      createdAt: now,
      updatedAt: now,
    };
  }

  async function seed() {
    await party(ORG_A);
    await party(ORG_B);
    const now = h.clock.now();
    await h.service.db.insert(backgroundChecks).values([
      {
        ...check('bgc_PA', ORG_A, A, 'party'),
        status: 'adverse',
        reviewOutcome: 'cleared',
        reviewedBy: 'usr_reviewer',
        reviewedAt: now,
        reviewNoteEnc: sealer().seal('Seen and cleared'),
      },
      check('bgc_MA', ORG_B, A, 'member'),
      check('bgc_MB', ORG_A, B, 'member'),
    ]);
    const site = { orgId: ORG_A, assignedBy: 'usr_owner', assignedAt: now };
    await h.service.db.insert(networkSiteSupervisors).values([
      { ...site, id: 'nss_A1', projectId: 'prj_1', userId: A, endedAt: now },
      { ...site, id: 'nss_A2', projectId: 'prj_2', userId: A },
      { ...site, id: 'nss_B', projectId: 'prj_3', userId: B },
    ]);
  }

  const others = async () => ({
    checks: await h.service.db
      .select()
      .from(backgroundChecks)
      .where(eq(backgroundChecks.subjectUserId, B)),
    sites: await h.service.db
      .select()
      .from(networkSiteSupervisors)
      .orderBy(asc(networkSiteSupervisors.id)),
  });

  it('exports checks without findings, waits for a site they run, erases findings', async () => {
    await seed();
    const part = networkPersonalData(deps());
    expect(part.name).toBe('core-api.network');

    const exported = await part.export(A);
    expect(ids(exported.background_checks)).toEqual(['bgc_MA', 'bgc_PA']);
    expect(ids(exported.site_supervisions)).toEqual(['nss_A1', 'nss_A2']);
    const text = JSON.stringify(exported);
    for (const hidden of ['mock_ref', 'findingsEnc', 'reviewNoteEnc', 'usr_reviewer', 'nss_B', B]) {
      expect(text).not.toContain(hidden);
    }

    expect(await part.blockers(A)).toEqual([
      { kind: 'site_supervision', ref: 'prj_2', reason: expect.any(String) },
    ]);
    expect(await part.blockers(B)).toEqual([
      { kind: 'site_supervision', ref: 'prj_3', reason: expect.any(String) },
    ]);

    const before = await others();
    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'background checks': 2 },
      held: [],
    });
    const theirs = await h.service.db
      .select()
      .from(backgroundChecks)
      .where(eq(backgroundChecks.subjectUserId, A));
    expect(theirs.find((c) => c.id === 'bgc_MA')).toMatchObject({
      status: 'withdrawn',
      consentWithdrawnAt: h.clock.now(),
      findingsEnc: null,
    });
    expect(theirs.find((c) => c.id === 'bgc_PA')).toMatchObject({
      status: 'adverse',
      reviewOutcome: 'cleared',
      findingsEnc: null,
      reviewNoteEnc: null,
    });
    expect(await others()).toEqual(before);

    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'background checks': 0 },
      held: [],
    });
    expect(await others()).toEqual(before);
  });

  it('waits for a check of their business still with the provider', async () => {
    await party(ORG_A);
    await h.service.db.insert(backgroundChecks).values({
      ...check('bgc_OPEN', ORG_A, A, 'party'),
      status: 'pending',
      findingsEnc: null,
      completedAt: null,
      validUntil: null,
    });
    const part = networkPersonalData(deps());
    expect(await part.blockers(A)).toEqual([
      { kind: 'background_check', ref: 'bgc_OPEN', reason: expect.any(String) },
    ]);
    expect(await part.blockers(B)).toEqual([]);
  });
});

describe('scheduling', () => {
  type Status = 'confirmed' | 'completed' | 'cancelled';

  function booking(id: string, subjectRef: string, from: number, status: Status, why?: string) {
    const now = h.clock.now();
    return {
      id,
      resourceId: 'rsc_1',
      type: 'site_visit' as const,
      status,
      startsAt: later(from),
      endsAt: later(from + 3_600_000),
      blockedFrom: later(from),
      blockedUntil: later(from + 3_600_000),
      subjectKind: 'user' as const,
      subjectRef,
      cancelReason: why ?? null,
      changedBy: why ? ('customer' as const) : null,
      meetingRef: `meet_${id}`,
      createdBy: 'test',
      createdAt: now,
      updatedAt: now,
    };
  }

  async function seed() {
    const now = h.clock.now();
    await h.service.db.insert(schedulingResources).values({
      id: 'rsc_1',
      kind: 'vendor',
      ref: ORG_A,
      name: 'Ravi Tiling',
      skills: ['site_visit'],
      status: 'active',
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
    await h.service.db
      .insert(schedulingBookings)
      .values([
        booking('bkg_A1', A, -2 * DAY, 'completed'),
        booking('bkg_A2', A, -DAY, 'cancelled', 'My mother is unwell'),
        booking('bkg_A3', A, 2 * DAY, 'confirmed'),
        booking('bkg_B1', B, 3 * DAY, 'confirmed'),
        booking('bkg_B2', B, -DAY / 2, 'cancelled', 'Travelling'),
      ]);
  }

  const others = () =>
    h.service.db
      .select()
      .from(schedulingBookings)
      .where(eq(schedulingBookings.subjectRef, B))
      .orderBy(asc(schedulingBookings.id));

  it('exports their bookings, waits for one to come, holds them with reasons erased', async () => {
    await seed();
    const part = schedulingPersonalData(deps());
    expect(part.name).toBe('core-api.scheduling');

    const exported = await part.export(A);
    expect(ids(exported.bookings)).toEqual(['bkg_A1', 'bkg_A2', 'bkg_A3']);
    const text = JSON.stringify(exported);
    for (const hidden of ['meet_', 'bkg_B1', 'bkg_B2', 'Travelling', B]) {
      expect(text).not.toContain(hidden);
    }
    expect(await part.blockers(A)).toEqual([
      { kind: 'booking', ref: 'bkg_A3', reason: expect.any(String) },
    ]);
    expect(await part.blockers(B)).toEqual([
      { kind: 'booking', ref: 'bkg_B1', reason: expect.any(String) },
    ]);

    const before = await others();
    const held = [
      {
        dataClass: 'bookings',
        count: 3,
        reason: HOLD_REASONS.logs,
        until: logsUntil(later(2 * DAY + 3_600_000)).toISOString(),
      },
    ];
    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'booking cancel reasons': 1 },
      held,
    });
    const [cancelled] = await h.service.db
      .select()
      .from(schedulingBookings)
      .where(eq(schedulingBookings.id, 'bkg_A2'));
    expect(cancelled).toMatchObject({ cancelReason: ERASED_TEXT, status: 'cancelled' });
    expect(await others()).toEqual(before);

    expect(await part.erase(A, context())).toEqual({
      deleted: {},
      detached: { 'booking cancel reasons': 0 },
      held,
    });
    expect(await others()).toEqual(before);
  });
});
