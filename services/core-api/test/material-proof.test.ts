// Proof of material authenticity (docs/design/material-proof.md; TP-06): a seller attaches a test
// certificate with its file to a project order, a replay is the same and a changed body refused;
// the customer checks it once the goods left (never "matches" without evidence, a differing batch
// always a mismatch); a checked certificate cannot be withdrawn; the customer's project home lists
// the materials used with the certificate and its check. A category that needs a certificate
// holds the goods until one names each line. A business's receiver checks its order, its members
// read. Search's badges follow Network's authorisations. Switched off, nothing is written. Other
// sellers, customers and businesses are refused throughout.
import { randomUUID } from 'node:crypto';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  catalogueCategories,
  catalogueVariants,
  commerceCartBuyers,
  configValues,
  networkBrandAuthorisations,
  networkBrands,
} from './schema';
import { commerceFixtures, PROJECT, SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

/**
 * Cases whose order is a project's materials order (the link between the products, editions.md §5
 * L11): where the default edition has the link, Combined.
 */
const describeLinked = describe.runIf(partOn(DEFAULT_EDITION, 'link.projectMaterials'));

let h: Harness;
const f = commerceFixtures(() => h);
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
});

type Client = ReturnType<Harness['client']>;
interface View {
  orderId: string;
  lines: { lineNo: number; required: boolean; covered: boolean }[];
  certificates: {
    id: string;
    standing: string;
    batch: string;
    file: { url: string | null } | null;
    checks: { outcome: string; byYou: boolean; checkerKind: string }[];
  }[];
  mayAttach: boolean;
  mayCheck: boolean;
}
type Res<T = View> = { response: Response; error?: unknown; data?: T };

const db = () => h.service.db;
const seller = () => h.client('seller-owner');
const sellerMember = () => h.client('seller-member');
const sellerTwo = () => h.client('seller-two-owner');
const customer = () => h.client('household-owner');
const outsider = () => h.client('outsider');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const keyed = (key: string = randomUUID()) => ({ 'idempotency-key': key });

const call = <T = View>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  header?: Record<string, string>,
  query?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(header ? { header } : {}), ...(query ? { query } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

/** A certificate file Media keeps for the organisation, as an upload leaves it. */
async function certificateFile(orgId: string = SELLER): Promise<string> {
  const id = newId('med');
  await db().execute(
    sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, created_by, created_at, updated_at)
        values (${id}, 'material_certificate', 'org', ${orgId}, ${`private/material_certificate/2026/10/${id}`}, 'application/pdf', 1000, 'ready', 'usr_s', now(), now())`,
  );
  return id;
}

const mill = (fileId: string, lineNos = [1], batch = 'HT-4471') => ({
  lineNos,
  kind: 'mill_test',
  issuer: 'Kajaria Ceramics Ltd, Unit 2',
  number: 'MTC/2026/0912',
  batch,
  issuedOn: '2026-10-01',
  fileId,
});

const attach = (
  orderId: string,
  body: unknown,
  key?: string,
  who: Client = seller(),
  orgId = SELLER,
) =>
  call(
    who,
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/certificates',
    { orgId, id: orderId },
    body,
    keyed(key),
  );
const mine = (orderId: string, who: Client = customer()) =>
  call(who, 'GET', '/v1/materials-orders/{id}/certificates', { id: orderId });
const myCheck = (orderId: string, certificateId: string, body: unknown, who: Client = customer()) =>
  call(
    who,
    'POST',
    '/v1/materials-orders/{id}/certificates/{certificateId}/checks',
    { id: orderId, certificateId },
    body,
    keyed(),
  );

/** A value of the register from a minute ago, as an activation leaves it. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

const projectDispatch = (id: string) =>
  f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...f.sellerPath(id),
    body: { vehicleNumber: 'ka01ab1234' },
  });
async function projectDelivered(id: string) {
  const sent = await projectDispatch(id);
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  const done = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
    ...f.sellerPath(id),
    body: { proofPhotoIds: [await f.proof()], receivedBy: 'Asha (site supervisor)' },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
}

describeLinked(
  'a project order’s certificate, attached, checked and listed as used (P1–P3, P5, P6, P9)',
  () => {
    it('runs the main flow', async () => {
      const order = await f.confirmed();
      const file = await certificateFile();

      // Attached once; the same key replays, another body with it is refused.
      const first = await attach(order.id, mill(file), 'cert-key-1');
      expect(first.response.status, JSON.stringify(first.error)).toBe(200);
      expect(first.data!.certificates).toHaveLength(1);
      expect((await attach(order.id, mill(file), 'cert-key-1')).data!.certificates).toHaveLength(1);
      expect(code(await attach(order.id, mill(file, [1], 'HT-9'), 'cert-key-1'))).toBe(
        'IDEMPOTENCY_MISMATCH',
      );
      // A file used already, another organisation's file, an unknown line, a member, another seller.
      expect(code(await attach(order.id, mill(file)))).toBe('CERTIFICATE_FILE_INVALID');
      expect(code(await attach(order.id, mill(await certificateFile(SELLER_TWO))))).toBe(
        'CERTIFICATE_FILE_INVALID',
      );
      expect(code(await attach(order.id, mill(await certificateFile(), [9])))).toBe(
        'CERTIFICATE_INVALID',
      );
      expect(
        (await attach(order.id, mill(await certificateFile()), undefined, sellerMember())).response
          .status,
      ).toBe(403);
      expect(
        (await attach(order.id, mill(await certificateFile()), undefined, sellerTwo(), SELLER_TWO))
          .response.status,
      ).toBe(404);

      const certificateId = first.data!.certificates[0]!.id;
      // Not checked before the goods leave; the customer reads it, nobody else does.
      expect(
        code(
          await myCheck(order.id, certificateId, {
            outcome: 'matches',
            documentSeen: true,
            markingSeen: true,
          }),
        ),
      ).toBe('ORDER_INVALID_STATE');
      expect((await mine(order.id, outsider())).response.status).toBe(404);

      await projectDelivered(order.id);
      const read = await mine(order.id);
      expect(read.response.status, JSON.stringify(read.error)).toBe(200);
      expect(read.data!.certificates[0]).toMatchObject({ standing: 'unchecked', batch: 'HT-4471' });
      expect(read.data!.mayCheck).toBe(true);

      // P6: no evidence, a differing batch without a note, then a matching batch.
      expect(
        code(
          await myCheck(order.id, certificateId, {
            outcome: 'matches',
            documentSeen: false,
            markingSeen: true,
          }),
        ),
      ).toBe('CHECK_NO_EVIDENCE');
      expect(
        code(
          await myCheck(order.id, certificateId, {
            outcome: 'matches',
            batchSeen: 'HT-9999',
            documentSeen: true,
            markingSeen: true,
          }),
        ),
      ).toBe('CHECK_NOTE_REQUIRED');
      const checked = await myCheck(order.id, certificateId, {
        outcome: 'matches',
        batchSeen: 'ht 4471',
        documentSeen: true,
        markingSeen: true,
      });
      expect(checked.response.status, JSON.stringify(checked.error)).toBe(200);
      expect(checked.data!.certificates[0]).toMatchObject({ standing: 'matches' });
      expect(checked.data!.certificates[0]!.checks[0]).toMatchObject({
        outcome: 'matches',
        byYou: true,
        checkerKind: 'customer',
      });
      // The seller sees the check, never who made it; a checked certificate stays.
      const sellerRead = await call(
        seller(),
        'GET',
        '/v1/orgs/{orgId}/seller-orders/{id}/certificates',
        {
          orgId: SELLER,
          id: order.id,
        },
      );
      expect(sellerRead.data!.certificates[0]!.checks[0]).toMatchObject({ byYou: false });
      const withdraw = await call(
        seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/certificates/{certificateId}/withdraw',
        { orgId: SELLER, id: order.id, certificateId },
        { reason: 'Wrong heat number typed.' },
      );
      expect(code(withdraw)).toBe('CERTIFICATE_CHECKED');

      // The project home's materials used (P9): the tiles with brand, certificate and its check.
      const used = await call<{
        lines: {
          description: string;
          brand: string;
          source: string;
          certificates: { standing: string }[];
        }[];
      }>(customer(), 'GET', '/v1/projects/{projectId}/materials-used', { projectId: PROJECT });
      expect(used.response.status, JSON.stringify(used.error)).toBe(200);
      expect(used.data!.lines).toHaveLength(2);
      const tiles = used.data!.lines.find((l) => l.certificates.length > 0)!;
      expect(tiles).toMatchObject({ brand: 'Kajaria', source: 'own' });
      expect(tiles.certificates[0]!.standing).toBe('matches');
      expect(
        (
          await call(outsider(), 'GET', '/v1/projects/{projectId}/materials-used', {
            projectId: PROJECT,
          })
        ).response.status,
      ).toBe(404);
      // Ops read it; every write left its audit row.
      expect(
        (
          await call(
            h.client('staff-commerce-manager'),
            'GET',
            '/admin/commerce/orders/{id}/certificates',
            { id: order.id },
          )
        ).response.status,
      ).toBe(200);
      const actions = (
        await db()
          .select({ action: auditLog.action })
          .from(auditLog)
          .where(eq(auditLog.aggregateId, certificateId))
      ).map((r) => r.action);
      expect(actions.sort()).toEqual([
        'commerce.material_certificate.attached',
        'commerce.material_certificate.checked',
      ]);
    });

    it('a seller withdraws an unchecked certificate; it covers nothing and cannot be checked', async () => {
      const order = await f.confirmed();
      const first = await attach(order.id, mill(await certificateFile()));
      const certificateId = first.data!.certificates[0]!.id;
      const withdrawn = await call(
        seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/certificates/{certificateId}/withdraw',
        { orgId: SELLER, id: order.id, certificateId },
        { reason: 'Wrong heat number typed.' },
      );
      expect(withdrawn.response.status, JSON.stringify(withdrawn.error)).toBe(200);
      expect(withdrawn.data!.certificates[0]!.standing).toBe('withdrawn');
      expect(withdrawn.data!.lines[0]!.covered).toBe(false);
      await projectDelivered(order.id);
      expect(
        code(
          await myCheck(order.id, certificateId, {
            outcome: 'matches',
            documentSeen: true,
            markingSeen: false,
          }),
        ),
      ).toBe('CERTIFICATE_WITHDRAWN');
    });
  },
);

describeLinked('Ops’ queue across orders (FG-11)', () => {
  type Queue = {
    certificates: {
      id: string;
      orderId: string;
      sellerOrgId: string;
      standing: string;
      withdrawn: { reason: string } | null;
      latestCheck: { outcome: string; note: string | null; checkerKind: string } | null;
    }[];
    next: string | null;
  };
  const queue = (standing?: string, who: Client = h.client('staff-commerce-manager')) =>
    call<Queue>(who, 'GET', '/admin/commerce/certificates', {}, undefined, undefined, {
      ...(standing ? { standing } : {}),
    });

  it('finds each certificate by its standing, the latest check deciding', async () => {
    const order = await f.confirmed();
    const ids: string[] = [];
    for (const batch of ['HT-1', 'HT-2', 'HT-3']) {
      const made = await attach(order.id, mill(await certificateFile(), [1], batch));
      expect(made.response.status, JSON.stringify(made.error)).toBe(200);
      ids.push(made.data!.certificates.find((c) => c.batch === batch)!.id);
    }
    const [checkedTwice, untouched, withdrawnOne] = ids as [string, string, string];
    const withdrawn = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/certificates/{certificateId}/withdraw',
      { orgId: SELLER, id: order.id, certificateId: withdrawnOne },
      { reason: 'Wrong heat number typed.' },
    );
    expect(withdrawn.response.status).toBe(200);
    await projectDelivered(order.id);
    const first = await myCheck(order.id, checkedTwice, {
      outcome: 'matches',
      batchSeen: 'HT-1',
      documentSeen: true,
      markingSeen: true,
    });
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    h.clock.advance(60_000);
    const second = await myCheck(order.id, checkedTwice, {
      outcome: 'mismatch',
      batchSeen: 'HT-77',
      documentSeen: true,
      markingSeen: false,
      note: 'The bars on site carry another heat number.',
    });
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);

    const mismatches = await queue('mismatch');
    expect(mismatches.response.status, JSON.stringify(mismatches.error)).toBe(200);
    expect(mismatches.data!.certificates).toEqual([
      expect.objectContaining({
        id: checkedTwice,
        orderId: order.id,
        sellerOrgId: SELLER,
        standing: 'mismatch',
        latestCheck: expect.objectContaining({
          outcome: 'mismatch',
          checkerKind: 'customer',
          note: 'The bars on site carry another heat number.',
        }),
      }),
    ]);
    expect((await queue('matches')).data!.certificates).toEqual([]);
    expect((await queue('unchecked')).data!.certificates.map((c) => c.id)).toEqual([untouched]);
    const gone = (await queue('withdrawn')).data!.certificates;
    expect(gone.map((c) => [c.id, c.withdrawn?.reason])).toEqual([
      [withdrawnOne, 'Wrong heat number typed.'],
    ]);
    const all = await queue();
    expect(all.data!.certificates.map((c) => c.id).sort()).toEqual([...ids].sort());
    expect(all.data!.next).toBeNull();
    // Ops only: a seller and a customer read none of it.
    expect((await queue(undefined, seller())).response.status).toBe(403);
    expect((await queue(undefined, customer())).response.status).toBe(403);
  });
});

describeLinked('a category that needs a certificate (P4)', () => {
  it('holds the goods until an active certificate names each line', async () => {
    const order = await f.confirmed();
    // Both lines sit under the materials root category.
    const [materials] = await db()
      .select({ id: catalogueCategories.id })
      .from(catalogueCategories)
      .where(eq(catalogueCategories.slug, 'materials'));
    await setting('commerce.material_proof.required', true, `category:${materials!.id}`);
    const read = await call(seller(), 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/certificates', {
      orgId: SELLER,
      id: order.id,
    });
    expect(read.data!.lines.map((l) => l.required)).toEqual([true, true]);
    const refused = await projectDispatch(order.id);
    expect(code(refused)).toBe('CERTIFICATE_REQUIRED');
    await attach(order.id, mill(await certificateFile(), [1]));
    expect(code(await projectDispatch(order.id))).toBe('CERTIFICATE_REQUIRED');
    await attach(order.id, mill(await certificateFile(), [2], 'WK-42-2026'));
    const sent = await projectDispatch(order.id);
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  });
});

// ---- A business's order and the badges ----

async function verifiedFirm() {
  const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
    body: {
      tier: 'gold',
      scope: 'default',
      discountBps: 1000,
      effectiveFrom: h.clock.now().toISOString(),
    },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  const at = { params: { path: { orgId: ORG_T } } };
  const owner = h.client('trade-owner');
  await owner.PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner.POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/** The firm's own-delivery order of tiles, paid, accepted and sent whole. */
async function firmOrderSent() {
  const set = await m.market();
  await verifiedFirm();
  const owner = h.client('trade-owner');
  expect((await owner.PUT('/v1/cart/buyer', { body: { orgId: ORG_T } })).response.status).toBe(200);
  const line = await owner.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: set.tiles } },
    body: { quantity: 10, city: 'Bengaluru' },
  });
  expect(line.response.status, JSON.stringify(line.error)).toBe(200);
  const placed = await owner.POST('/v1/checkouts', {
    params: { header: keyed() },
    body: { addressId: SITE, contact: CONTACT } as never,
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  await m.pay(placed.data!.checkout);
  const id = placed.data!.checkout.orders[0]!.id;
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: { orgId: SELLER, id } },
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { ...set, id };
}

describe('a business’s order (P5)', () => {
  it('its receiver checks, its members read, a person’s route refuses it', async () => {
    const { id } = await firmOrderSent();
    const first = await attach(id, mill(await certificateFile()));
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    const certificateId = first.data!.certificates[0]!.id;
    const sent = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
      params: { path: { orgId: SELLER, id } },
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    const at = { orgId: ORG_T, orderId: id };
    const check = (who: Client) =>
      call(
        who,
        'POST',
        '/v1/orgs/{orgId}/receiving/{orderId}/certificates/{certificateId}/checks',
        { ...at, certificateId },
        {
          outcome: 'mismatch',
          documentSeen: true,
          markingSeen: false,
          note: 'No ISI mark on the boxes.',
        },
        keyed(),
      );
    const read = await call(
      h.client('trade-member'),
      'GET',
      '/v1/orgs/{orgId}/receiving/{orderId}/certificates',
      at,
    );
    expect(read.response.status, JSON.stringify(read.error)).toBe(200);
    expect((await check(h.client('trade-member'))).response.status).toBe(403);
    expect((await check(h.client('org-owner'))).response.status).toBe(403);
    const done = await check(h.client('trade-receiver'));
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data!.certificates[0]).toMatchObject({ standing: 'mismatch' });
    expect(done.data!.certificates[0]!.checks[0]).toMatchObject({ checkerKind: 'business' });
    expect(code(await mine(id, h.client('trade-owner')))).toBe('BUSINESS_ORDER');
  });
});

describe('badges for search (P7) and the switch', () => {
  it('follow the brand’s authorisations; off, nothing is written and no badge shows', async () => {
    const set = await m.market();
    const [variant] = await db()
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, set.tiles));
    const productId = variant!.productId;
    const badges = () =>
      call<{ badges: { productId: string; role: string }[] }>(
        outsider(),
        'GET',
        '/v1/commerce/authorised-badges',
        {},
        undefined,
        undefined,
        { productIds: productId },
      );
    expect((await badges()).data!.badges).toEqual([]);
    const now = h.clock.now();
    const brandId = newId('brn');
    await db().insert(networkBrands).values({
      id: brandId,
      orgId: SELLER_TWO,
      name: 'Kajaria',
      nameKey: 'kajaria',
      trademarkNumber: 'TM-1234567',
      status: 'verified',
      createdBy: 'usr_s',
      createdAt: now,
      updatedAt: now,
    });
    const authId = newId('bau');
    await db()
      .insert(networkBrandAuthorisations)
      .values({
        id: authId,
        brandId,
        partnerOrgId: SELLER,
        role: 'dealer',
        stateCodes: ['29'],
        tier: 'gold',
        status: 'active',
        createdBy: 'usr_s',
        createdAt: now,
      });
    expect((await badges()).data!.badges).toEqual([
      { productId, role: 'dealer', brand: 'Kajaria' },
    ]);
    await db()
      .update(networkBrandAuthorisations)
      .set({ status: 'revoked', revokedAt: now, revokedBy: 'usr_s' })
      .where(and(eq(networkBrandAuthorisations.id, authId)));
    expect((await badges()).data!.badges).toEqual([]);

    await setting('commerce.material_proof.enabled', false);
    await db()
      .update(networkBrandAuthorisations)
      .set({ status: 'active', revokedAt: null, revokedBy: null })
      .where(eq(networkBrandAuthorisations.id, authId));
    expect((await badges()).data!.badges).toEqual([]);
  });
});

describeLinked('switched off (§7)', () => {
  it('attaches nothing, and what was recorded stays readable', async () => {
    const order = await f.confirmed();
    const first = await attach(order.id, mill(await certificateFile()));
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    await setting('commerce.material_proof.enabled', false);
    expect(code(await attach(order.id, mill(await certificateFile(), [2])))).toBe(
      'MATERIAL_PROOF_OFF',
    );
    const read = await call(seller(), 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/certificates', {
      orgId: SELLER,
      id: order.id,
    });
    expect(read.data!.certificates).toHaveLength(1);
    expect(read.data!.mayAttach).toBe(false);
  });
});
