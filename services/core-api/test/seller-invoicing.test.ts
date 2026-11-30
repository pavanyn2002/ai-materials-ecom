// Invoicing for sellers (docs/design/seller-invoicing.md; FG-06), on Postgres with the harness's
// Payments fakes: the seller's owner accepts the written authority in Seller Hub, withdraws it (the
// history kept, audited, once per round) and accepts it again; a dispatch that would issue its goods
// invoice is refused without it while required, invoiced in the grace, and refused once withdrawn
// even while not required; the owner declares its turnover band, and the goods invoice carries the
// IRN flag only above the threshold; Ops list sellers beside vendors.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { networkInvoicingAuthorityRevocations } from './schema';
import { authorityTextSha256, SHIPPED_AUTHORITY_TEXT } from '../src/modules/network';
import { configValues } from '../src/modules/settings';
import { SELLER, SITE } from './commerce-fixtures';
import { PRINCIPALS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const SHA = authorityTextSha256(SHIPPED_AUTHORITY_TEXT);
const OWNER = (PRINCIPALS['seller-owner'] as { userId: string }).userId;
type Client = ReturnType<Harness['client']>;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const path = { params: { path: { orgId: SELLER } } };

const view = (who: Client = m.seller()) =>
  who.GET('/v1/orgs/{orgId}/network/invoicing-authority', path);
const accept = (who: Client = m.seller()) =>
  who.POST('/v1/orgs/{orgId}/network/invoicing-authority', {
    ...path,
    body: { version: '2026-11-v1', textSha256: SHA, accept: true },
  });
const revoke = (reason?: string, who: Client = m.seller()) =>
  who.POST('/v1/orgs/{orgId}/network/invoicing-authority/revoke', {
    ...path,
    body: { confirm: true, ...(reason ? { reason } : {}) },
  });
const declare = (turnoverBand: string, who: Client = m.seller()) =>
  who.PUT('/v1/orgs/{orgId}/network/einvoicing', {
    ...path,
    body: { turnoverBand: turnoverBand as never },
  });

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

/** The market, with no authority accepted (the table is append-only, so truncated). */
async function market() {
  const set = await m.market();
  await h.service.db.execute(
    sql`truncate network_invoicing_authority_revocations, network_invoicing_authorities`,
  );
  return set;
}

/** Four boxes paid whole and accepted by the seller: the next step invoices them. */
async function accepted(set: Awaited<ReturnType<typeof market>>) {
  await m.addToCart(set.tiles, 4);
  const placed = await m.customer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT },
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const checkout = placed.data!.checkout;
  const id = checkout.orders[0]!.id;
  await m.pay(checkout);
  const ok = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: { orgId: SELLER, id } },
    body: { promisedDate: '2026-10-14' },
  });
  expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
  return id;
}
const dispatch = (id: string) =>
  m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    params: { path: { orgId: SELLER, id } },
    body: { vehicleNumber: 'KA01AB1234' },
  });
const goodsInvoices = () => h.orderInvoices.issued.filter((i) => i.kind === 'supply');

describe('the seller’s written authority (FG-06, §2)', () => {
  it('is accepted, withdrawn with its reason and accepted again, its history kept', async () => {
    await market();
    expect((await view()).data).toMatchObject({
      status: 'missing',
      needed: true,
      partyKind: 'seller',
      history: [],
      einvoicing: { band: null, applies: false, thresholdPaise: '5000000000' },
    });
    expect((await accept()).data).toMatchObject({ status: 'current', authorises: true });

    // Nothing to withdraw twice, and a member or staff cannot withdraw it.
    expect((await revoke(undefined, h.client('seller-member'))).response.status).toBe(403);
    const done = await revoke('Moving to our own billing');
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data).toMatchObject({ status: 'revoked', authorises: false, latest: null });
    expect(code(await revoke())).toBe('INVOICING_AUTHORITY_NOT_GIVEN');
    const rows = await h.service.db
      .select()
      .from(networkInvoicingAuthorityRevocations)
      .where(eq(networkInvoicingAuthorityRevocations.orgId, SELLER));
    expect(rows).toEqual([
      expect.objectContaining({ round: 0, revokedBy: OWNER, reason: 'Moving to our own billing' }),
    ]);

    // Accepting again is a new acceptance in the next round.
    const again = await accept();
    expect(again.data).toMatchObject({ status: 'current', latest: { version: '2026-11-v1' } });
    expect(again.data!.history.map((e) => [e.event, e.round])).toEqual([
      ['accepted', 1],
      ['revoked', 0],
      ['accepted', 0],
    ]);
    const audits = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, SELLER));
    expect(audits.map((a) => a.action).filter((a) => a.includes('invoicing_authority'))).toEqual(
      expect.arrayContaining([
        'network.invoicing_authority.accepted',
        'network.invoicing_authority.revoked',
      ]),
    );

    // Append-only.
    await expect(
      h.service.db
        .update(networkInvoicingAuthorityRevocations)
        .set({ reason: 'changed' })
        .where(eq(networkInvoicingAuthorityRevocations.orgId, SELLER)),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/append-only/) }),
    });
  });

  it('refuses the dispatch that would invoice without it, and invoices once accepted', async () => {
    const set = await market();
    await inForce('network.invoicing_authority.required', true);
    const id = await accepted(set);
    const refused = await dispatch(id);
    expect(refused.response.status).toBe(409);
    expect(refused.error).toMatchObject({
      error: {
        code: 'INVOICING_AUTHORITY_MISSING',
        message: expect.stringContaining('Seller Hub under Invoicing'),
      },
    });
    expect(goodsInvoices()).toHaveLength(0);

    await accept();
    const sent = await dispatch(id);
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    expect(goodsInvoices()).toHaveLength(1);
  });

  it('invoices a seller that has not accepted while the grace lasts', async () => {
    const set = await market();
    await inForce('network.invoicing_authority.required', true);
    await inForce('network.invoicing_authority.grace_until', '2099-12-31');
    expect((await view()).data).toMatchObject({
      status: 'missing',
      authorises: true,
      inGrace: true,
      terms: { graceUntil: '2099-12-31' },
    });
    const id = await accepted(set);
    expect((await dispatch(id)).response.status).toBe(200);
  });

  it('refuses once withdrawn, even while not required and in the grace', async () => {
    const set = await market();
    await inForce('network.invoicing_authority.grace_until', '2099-12-31');
    await accept();
    await revoke();
    const id = await accepted(set);
    expect(code(await dispatch(id))).toBe('INVOICING_AUTHORITY_MISSING');
    expect(goodsInvoices()).toHaveLength(0);
  });

  it('asks nothing of a seller that never withdrew while not required, as shipped', async () => {
    const set = await market();
    const id = await accepted(set);
    expect((await dispatch(id)).response.status).toBe(200);
    expect(goodsInvoices()[0]!.input).not.toHaveProperty('supplierEinvoicing');
  });
});

describe('the seller’s turnover band and its IRNs (FG-06, §3)', () => {
  it('is declared by the owner only, audited, and the same band again changes nothing', async () => {
    await market();
    expect((await declare('5cr_to_10cr', h.client('seller-member'))).response.status).toBe(403);
    const done = await declare('5cr_to_10cr');
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data!.einvoicing).toMatchObject({ band: '5cr_to_10cr', applies: true });
    await declare('5cr_to_10cr');
    // Never lowered by the owner (any year since 2017-18).
    expect(code(await declare('upto_5cr'))).toBe('EINVOICING_BAND_LOWER');
    await declare('10cr_to_20cr');
    const audits = await h.service.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.action, 'network.einvoicing.declared'))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
    expect(audits.map((a) => a.after)).toEqual([
      expect.objectContaining({ from: null, to: '5cr_to_10cr' }),
      expect.objectContaining({ from: '5cr_to_10cr', to: '10cr_to_20cr' }),
    ]);
    expect((await declare('a_lot')).response.status).toBe(400);
    expect((await view()).data!.einvoicing.band).toBe('10cr_to_20cr');
  });

  it('flags the goods invoice for an IRN only above the threshold', async () => {
    const set = await market();
    await declare('10cr_to_20cr');
    const first = await accepted(set);
    expect((await dispatch(first)).response.status).toBe(200);
    expect(goodsInvoices()[0]!.input).toMatchObject({ supplierEinvoicing: true });

    // The CA raises the threshold to ₹20 crore: the same band no longer needs one.
    await inForce('tax.einvoice.supplier_threshold_paise', 20_000_000_000);
    expect((await view()).data!.einvoicing).toMatchObject({
      applies: false,
      thresholdPaise: '20000000000',
    });
    const second = await accepted(set);
    expect((await dispatch(second)).response.status).toBe(200);
    expect(goodsInvoices()[1]!.input).not.toHaveProperty('supplierEinvoicing');
  });
});

describe('Ops’ list with sellers (network:read)', () => {
  it('lists sellers beside vendors, filters by kind and shows a withdrawal and the band', async () => {
    await market();
    await accept();
    await revoke();
    await declare('above_500cr');
    const sellers = await h.client('staff-admin').GET('/admin/network/invoicing-authorities', {
      params: { query: { kind: 'seller' } },
    });
    expect(sellers.response.status, JSON.stringify(sellers.error)).toBe(200);
    const mine = sellers.data!.parties.find((p) => p.orgId === SELLER);
    expect(mine).toMatchObject({
      partyKind: 'seller',
      status: 'revoked',
      authorises: false,
      einvoicing: { band: 'above_500cr', applies: true },
    });
    expect(sellers.data!.parties.every((p) => p.partyKind === 'seller')).toBe(true);
    // Withdrawn first.
    expect(sellers.data!.parties[0]!.status).toBe('revoked');
    const revoked = await h.client('staff-admin').GET('/admin/network/invoicing-authorities', {
      params: { query: { status: 'revoked' } },
    });
    expect(revoked.data!.parties.map((p) => p.orgId)).toEqual([SELLER]);
    expect((await m.seller().GET('/admin/network/invoicing-authorities')).response.status).toBe(
      403,
    );
  });
});
