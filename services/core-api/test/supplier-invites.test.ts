// Supplier-led onboarding (docs/design/supplier-invites.md, R2-53): the plan's verify (an invite
// never makes an account without the invitee's own sign-in; the attribution survives sign-up into
// the trade application; a seller sees only its own invitees), phone invites kept masked and
// deduplicated, V2's refusals, and Ops' queue putting the invited application first.
import { auditLog } from '@platform/db-kit';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { growthSupplierAttributions, growthSupplierInvites } from './schema';
import { ORG_B, ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { commerceFixtures } from './commerce-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

let h: Harness;
const f = commerceFixtures(() => h);
const SELLER_TWO_ORG = (PRINCIPALS['seller-two-owner'] as { activeOrg: { id: string } }).activeOrg
  .id;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  // Both sellers are verified sellers in Network (V4: invites are a verified seller's).
  await f.sellerParty(ORG_B);
  await f.sellerParty(SELLER_TWO_ORG, { legalName: 'Second Seller Pvt Ltd' } as never);
});

const DAY = 86_400_000;
const userOf = (name: string) => (PRINCIPALS[name] as { userId: string }).userId;
const TRADE_USER = userOf('trade-owner');
const seller = () => h.client('seller-owner');
const at = (orgId: string) => ({ params: { path: { orgId } } });
/** Identity's facts: the trade owner's account was made today. */
const madeAt = (at: Date, userId = TRADE_USER) =>
  h.subjects.set(userId, { createdAt: at, orgKind: null, memberIds: [] });

const claim = (code: string, who = 'trade-owner') =>
  h.client(who).POST('/v1/me/supplier-invite', { body: { code } });

describe('the seller’s invites (§3, V4)', () => {
  it('has one link, and one invite per number kept as its last four digits', async () => {
    const first = await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B));
    expect(first.data, JSON.stringify(first.error)).toMatchObject({ phones: [], invitees: [] });
    const again = await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B));
    expect(again.data!.linkCode).toBe(first.data!.linkCode);

    const invited = await seller().POST('/v1/orgs/{orgId}/supplier-invites/phones', {
      ...at(ORG_B),
      body: {
        phones: [{ phone: '98450 12345', label: 'Ravi (carpenter)' }, { phone: '+91 98450 67890' }],
      },
    });
    expect(invited.data, JSON.stringify(invited.error)).toMatchObject({
      invites: [
        { phoneLast4: '2345', label: 'Ravi (carpenter)', phone: '+919845012345' },
        { phoneLast4: '7890', label: null, phone: '+919845067890' },
      ],
    });
    // The same number again answers the same invite; the full number is not stored.
    const same = await seller().POST('/v1/orgs/{orgId}/supplier-invites/phones', {
      ...at(ORG_B),
      body: { phones: [{ phone: '9845012345' }] },
    });
    expect(same.data!.invites[0]!.code).toBe(invited.data!.invites[0]!.code);
    const rows = await h.service.db.select().from(growthSupplierInvites);
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain('9845012345');
    const bad = await seller().POST('/v1/orgs/{orgId}/supplier-invites/phones', {
      ...at(ORG_B),
      body: { phones: [{ phone: '12345678' }] },
    });
    expect(bad.error?.error.code).toBe('PHONES_INVALID');
    // Another organisation's page is not this seller's to read.
    const other = await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_T));
    expect(other.response.status).toBe(403);
  });
});

describe('the plan’s verify: attribution through sign-up (V1–V3)', () => {
  it('attributes a signed-in user once, into their trade application, fast-tracked for Ops', async () => {
    const link = (await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B))).data!
      .linkCode;
    // Nothing is made by inviting: no attribution until someone signed in uses the code.
    expect(await h.service.db.select().from(growthSupplierAttributions)).toEqual([]);
    madeAt(h.clock.now());
    const claimed = await claim(link.toLowerCase());
    expect(claimed.data, JSON.stringify(claimed.error)).toMatchObject({
      // The trade business they own is linked at once; it shows once they apply (V4).
      attribution: { sellerOrgId: ORG_B, tradeOrgId: ORG_T },
    });
    expect((await claim(link)).response.status).toBe(200);
    const mine = await h.client('trade-owner').GET('/v1/me/supplier-invite');
    expect(mine.data!.attribution).toMatchObject({ sellerOrgId: ORG_B });

    // The trade application records the business; the seller then sees it and its standing.
    const saved = await h.client('trade-owner').PUT('/v1/orgs/{orgId}/network', {
      ...at(ORG_T),
      body: DESIGN_FIRM as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    const [row] = await h.service.db.select().from(growthSupplierAttributions);
    expect(row!.tradeOrgId).toBe(ORG_T);
    const view = await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B));
    expect(view.data!.invitees).toMatchObject([
      { via: 'link', business: { status: 'draft' }, orders: 0, goodsPaise: '0' },
    ]);
    // Another seller sees none of it.
    const elsewhere = await h
      .client('seller-two-owner')
      .GET('/v1/orgs/{orgId}/supplier-invites', at(SELLER_TWO_ORG));
    expect(elsewhere.data!.invitees).toEqual([]);

    // Ops' queue: the invited application first, with who invited it.
    const queue = await h.client('staff-ops').GET('/admin/network/parties', {
      params: { query: { kind: 'trade_buyer' } },
    });
    expect(queue.data!.parties[0]).toMatchObject({ orgId: ORG_T, invitedBy: expect.any(String) });

    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'growth.supplier_invite.%'));
    // Both sellers' links were made on their first view; one claim.
    expect(audits.map((a) => a.action).sort()).toEqual([
      'growth.supplier_invite.claimed',
      'growth.supplier_invite.created',
      'growth.supplier_invite.created',
    ]);
  });

  it('refuses a second seller, the seller’s own member, an old account and an unknown code', async () => {
    const link = (await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B))).data!
      .linkCode;
    const other = (
      await h
        .client('seller-two-owner')
        .GET('/v1/orgs/{orgId}/supplier-invites', at(SELLER_TWO_ORG))
    ).data!.linkCode;
    expect((await claim('ZZZZZZZZ')).error?.error.code).toBe('INVITE_UNKNOWN');
    madeAt(new Date(h.clock.now().getTime() - 8 * DAY));
    const old = await claim(link);
    expect(old.error?.error.code, JSON.stringify(old.data ?? old.error)).toBe(
      'INVITE_EXISTING_ACCOUNT',
    );
    madeAt(h.clock.now());
    expect((await claim(link, 'seller-owner')).error?.error.code).toBe('INVITE_SELF');
    expect((await claim(link)).response.status).toBe(200);
    expect((await claim(other)).error?.error.code).toBe('ALREADY_INVITED');
    const rows = await h.service.db
      .select()
      .from(growthSupplierAttributions)
      .where(eq(growthSupplierAttributions.userId, TRADE_USER));
    expect(rows.map((r) => r.sellerOrgId)).toEqual([ORG_B]);
  });
});

describe('only a verified seller invites (V4, Q3)', () => {
  it('refuses a business that is not a verified seller, and its codes once it is not', async () => {
    const link = (await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B))).data!
      .linkCode;
    await h.service.db.execute(
      sql`update network_parties set status = 'suspended' where org_id = ${ORG_B}`,
    );
    const page = await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B));
    expect(page.error?.error.code).toBe('NOT_A_SELLER');
    madeAt(h.clock.now());
    expect((await claim(link)).error?.error.code).toBe('INVITE_UNKNOWN');
  });

  it('links the business at once when the invitee applied before using the code', async () => {
    const link = (await seller().GET('/v1/orgs/{orgId}/supplier-invites', at(ORG_B))).data!
      .linkCode;
    const saved = await h.client('trade-owner').PUT('/v1/orgs/{orgId}/network', {
      ...at(ORG_T),
      body: DESIGN_FIRM as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    madeAt(h.clock.now());
    const claimed = await claim(link);
    expect(claimed.data!.attribution.tradeOrgId).toBe(ORG_T);
  });
});
