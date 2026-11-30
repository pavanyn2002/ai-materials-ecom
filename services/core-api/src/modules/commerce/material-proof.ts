// Proof of material authenticity (docs/design/material-proof.md; TP-06): the seller's test
// certificates on an order, the buying side's checks of them, the category gate before goods
// leave, the materials used on a customer's project and the authorised-seller badges for search.
// It records what the seller declared and what a buyer-side person saw; it never decides that
// goods are genuine (P8).
import { createHash } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  judgeCheck,
  mayAttach,
  mayCheck,
  missingCertificates,
  normaliseBatch,
  requiredLines,
  standing,
  strongestBadge,
  type BadgeRole,
  type CertificateKind,
  type CheckerKind,
  type CheckOutcome,
  type Standing,
} from './material-proof-rules';
import {
  MATERIAL_PROOF_ENABLED,
  MATERIAL_PROOF_MAX,
  MATERIAL_PROOF_REQUIRED,
} from './material-proof-settings';
import { certificateQueue, type QueueFilter } from './material-proof-staff';
import type { CommercePorts, SupplyChain } from './ports';
import type { PartLine } from './receiving-rules';
import { commercePriceItems, materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import {
  commerceCertificateChecks,
  commerceMaterialCertificates,
  type CertificateCheck,
  type MaterialCertificate,
} from './schema-material-proof';
import { commerceOrderDispatches } from './schema-receiving';
import type { Actor, OrderStore } from './store';

/** Delivered or later: what "materials used" lists (P9). */
const USED = ['delivered', 'claimed', 'returning', 'released'] as const;
/** At most this many orders on one project's list (§4). */
const USED_ORDERS = 200;
/** Products per badge read (§4). */
export const BADGE_PRODUCTS = 48;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such order.');
const off = () =>
  new AppError('MATERIAL_PROOF_OFF', 409, 'Test certificates are switched off for now.');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const target = (id: string) => ({ type: 'material_certificate', id });

/** A certificate the seller attaches (P1). */
export interface CertificateInput {
  lineNos: number[];
  kind: CertificateKind;
  issuer: string;
  number: string;
  batch: string;
  /** `YYYY-MM-DD`. */
  issuedOn?: string | null | undefined;
  fileId: string;
}

/** A buyer-side check (P5, P6). */
export interface CheckInput {
  outcome: CheckOutcome;
  batchSeen?: string | null | undefined;
  documentSeen: boolean;
  markingSeen: boolean;
  note?: string | null | undefined;
}

/** Who reads: the seller, the buying side (with the viewer's id) or Ops. */
type Viewer = { kind: 'seller' } | { kind: 'buyer'; userId: string } | { kind: 'staff' };

export interface CheckView {
  id: string;
  outcome: CheckOutcome;
  batchSeen: string | null;
  documentSeen: boolean;
  markingSeen: boolean;
  note: string | null;
  checkerKind: CheckerKind;
  /** The viewer made it. */
  byYou: boolean;
  checkedAt: Date;
}

export interface CertificateView {
  id: string;
  lineNos: number[];
  kind: CertificateKind;
  issuer: string;
  number: string;
  batch: string;
  issuedOn: string | null;
  file: { status: string; url: string | null } | null;
  attachedAt: Date;
  standing: Standing;
  withdrawn: { at: Date; reason: string } | null;
  checks: CheckView[];
}

export interface OrderCertificatesView {
  orderId: string;
  status: string;
  enabled: boolean;
  lines: {
    lineNo: number;
    description: string;
    quantity: number;
    unit: string;
    /** P4: its category needs a certificate before it leaves. */
    required: boolean;
    /** An active certificate names it. */
    covered: boolean;
  }[];
  certificates: CertificateView[];
  /** The seller may attach now (P2). */
  mayAttach: boolean;
  /** The buying side may check now (P5). */
  mayCheck: boolean;
}

export interface UsedLine {
  orderId: string;
  /** The customer's own project order, or the contracted vendor's purchase for the project. */
  source: 'own' | 'contractor';
  deliveredAt: Date | null;
  sellerName: string;
  /** The seller's badge for the line's brand (P7); null without one. */
  authorised: BadgeRole | null;
  lineNo: number;
  description: string;
  brand: string;
  quantity: number;
  unit: string;
  /** The batches the seller named on its parts for this line. */
  batches: string[];
  certificates: CertificateView[];
}

export function createMaterialProof(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  supply: SupplyChain;
  store: Pick<OrderStore, 'audit'>;
}) {
  const { db, clock, settings, ports, supply, store } = deps;
  const c = commerceMaterialCertificates;
  const k = commerceCertificateChecks;
  const enabled = () => settings.at(MATERIAL_PROOF_ENABLED);

  // ---- Reading an order's certificates ----

  async function certificatesOf(orderIds: readonly string[]) {
    if (orderIds.length === 0) return { certificates: [], checks: [] };
    const certificates = await db
      .select()
      .from(c)
      .where(inArray(c.orderId, [...orderIds]))
      .orderBy(asc(c.createdAt), asc(c.id));
    const checks =
      certificates.length === 0
        ? []
        : await db
            .select()
            .from(k)
            .where(
              inArray(
                k.certificateId,
                certificates.map((x) => x.id),
              ),
            )
            .orderBy(desc(k.checkedAt), desc(k.id));
    return { certificates, checks };
  }

  async function viewsOf(
    certificates: readonly MaterialCertificate[],
    checks: readonly CertificateCheck[],
    viewer: Viewer,
  ): Promise<CertificateView[]> {
    const urls = await ports.fileUrls(certificates.map((x) => x.fileId));
    return certificates.map((x) => {
      const own = checks.filter((ch) => ch.certificateId === x.id);
      return {
        id: x.id,
        lineNos: x.lineNos,
        kind: x.kind,
        issuer: x.issuer,
        number: x.number,
        batch: x.batch,
        issuedOn: x.issuedOn,
        file: urls.get(x.fileId) ?? null,
        attachedAt: x.createdAt,
        standing: standing(x, own),
        withdrawn:
          x.withdrawnAt && x.withdrawReason
            ? { at: x.withdrawnAt, reason: x.withdrawReason }
            : null,
        checks: own.map((ch) => ({
          id: ch.id,
          outcome: ch.outcome,
          batchSeen: ch.batchSeen,
          documentSeen: ch.documentSeen,
          markingSeen: ch.markingSeen,
          note: ch.note,
          checkerKind: ch.checkerKind,
          byYou: viewer.kind === 'buyer' && ch.checkedBy === viewer.userId,
          checkedAt: ch.checkedAt,
        })),
      };
    });
  }

  /** P4: the order's lines (or a part's) whose category, or an ancestor, needs a certificate. */
  async function requiredOf(order: MaterialsOrder, lineNos?: readonly number[]) {
    if (!enabled()) return [];
    const lines = order.lines.filter((l) => !lineNos || lineNos.includes(l.lineNo));
    const variants = new Map(
      (await ports.variants([...new Set(lines.map((l) => l.variantId))])).map((v) => [v.id, v]),
    );
    const now = clock.now();
    return requiredLines(
      lines.map((l) => ({
        lineNo: l.lineNo,
        categoryPath: variants.get(l.variantId)?.categoryPath ?? [l.categoryId],
      })),
      (categoryId) => settings.at(MATERIAL_PROOF_REQUIRED, now, `category:${categoryId}`),
    );
  }

  async function orderView(order: MaterialsOrder, viewer: Viewer): Promise<OrderCertificatesView> {
    const [{ certificates, checks }, required] = await Promise.all([
      certificatesOf([order.id]),
      requiredOf(order),
    ]);
    const active = certificates.filter((x) => !x.withdrawnAt);
    const covered = new Set(active.flatMap((x) => x.lineNos));
    const on = enabled();
    return {
      orderId: order.id,
      status: order.status,
      enabled: on,
      lines: order.lines.map((l) => ({
        lineNo: l.lineNo,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        required: required.includes(l.lineNo),
        covered: covered.has(l.lineNo),
      })),
      certificates: await viewsOf(certificates, checks, viewer),
      mayAttach: on && mayAttach(order.status),
      mayCheck: on && mayCheck(order.status),
    };
  }

  // ---- Whose order ----

  async function sellerOrder(sellerOrgId: string, orderId: string): Promise<MaterialsOrder> {
    const [order] = await db
      .select()
      .from(materialsOrders)
      .where(and(eq(materialsOrders.id, orderId), eq(materialsOrders.sellerOrgId, sellerOrgId)));
    if (!order) throw notFound();
    return order;
  }

  /** P5: a person's own project order, or their personal marketplace order. */
  async function personalOrder(userId: string, orderId: string): Promise<MaterialsOrder> {
    const [row] = await db
      .select({ order: materialsOrders, checkout: commerceCheckouts })
      .from(materialsOrders)
      .leftJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(eq(materialsOrders.id, orderId));
    if (!row) throw notFound();
    const { order, checkout } = row;
    if (order.kind === 'project') {
      if (order.customerId !== userId) throw notFound();
      return order;
    }
    if (!checkout || checkout.customerId !== userId) throw notFound();
    if (checkout.buyerOrgId) {
      throw new AppError(
        'BUSINESS_ORDER',
        409,
        'This order is the business’s: its receivers check it under the business.',
      );
    }
    return order;
  }

  /** P5: a marketplace order the business bought; another's looks absent. */
  async function businessOrder(orgId: string, orderId: string): Promise<MaterialsOrder> {
    const [row] = await db
      .select({ order: materialsOrders })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(
        and(
          eq(materialsOrders.id, orderId),
          eq(materialsOrders.kind, 'marketplace'),
          eq(commerceCheckouts.buyerOrgId, orgId),
        ),
      );
    if (!row) throw notFound();
    return row.order;
  }

  async function anyOrder(orderId: string): Promise<MaterialsOrder> {
    const [order] = await db.select().from(materialsOrders).where(eq(materialsOrders.id, orderId));
    if (!order) throw notFound();
    return order;
  }

  // ---- Writes ----

  async function attach(
    sellerOrgId: string,
    orderId: string,
    input: CertificateInput,
    key: string,
    actor: Actor,
  ): Promise<MaterialCertificate> {
    if (!enabled()) throw off();
    const order = await sellerOrder(sellerOrgId, orderId);
    const lineNos = [...new Set(input.lineNos)].sort((a, b) => a - b);
    const body = { ...input, lineNos, issuedOn: input.issuedOn ?? null };
    const hash = digest({ orderId, ...body });
    const [replay] = await db
      .select()
      .from(c)
      .where(and(eq(c.sellerOrgId, sellerOrgId), eq(c.requestKey, key)));
    if (replay) {
      if (replay.requestHash !== hash) {
        throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
      }
      return replay;
    }
    const known = new Set(order.lines.map((l) => l.lineNo));
    const today = clock.now().toISOString().slice(0, 10);
    const problems = [
      ...(lineNos.length === 0 || lineNos.some((n) => !known.has(n)) ? ['lineNos'] : []),
      ...(normaliseBatch(input.batch) === '' ? ['batch'] : []),
      ...(body.issuedOn && body.issuedOn > today ? ['issuedOn'] : []),
    ];
    if (problems.length > 0) {
      throw new AppError('CERTIFICATE_INVALID', 422, 'The certificate is not right.', {
        problems,
      });
    }
    const files = (await ports.certificateFiles?.(sellerOrgId, [input.fileId])) ?? new Set();
    const [taken] = await db.select({ id: c.id }).from(c).where(eq(c.fileId, input.fileId));
    if (!files.has(input.fileId) || taken) {
      throw new AppError(
        'CERTIFICATE_FILE_INVALID',
        422,
        'Upload the certificate’s file as your business first; one file is one certificate.',
      );
    }
    return db.transaction(async (tx) => {
      // One writer at a time per order, so the limit holds.
      const [locked] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.id, order.id))
        .for('update');
      if (!locked || !mayAttach(locked.status)) {
        throw new AppError(
          'ORDER_INVALID_STATE',
          409,
          'Certificates are attached from payment until delivery.',
        );
      }
      const active = await tx
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.orderId, order.id), isNull(c.withdrawnAt)));
      if (active.length >= settings.at(MATERIAL_PROOF_MAX)) {
        throw new AppError('CERTIFICATE_LIMIT', 409, 'This order carries as many as allowed.');
      }
      const [row] = await tx
        .insert(c)
        .values({
          id: newId('mtc'),
          orderId: order.id,
          sellerOrgId,
          lineNos,
          kind: input.kind,
          issuer: input.issuer,
          number: input.number,
          batch: input.batch,
          issuedOn: body.issuedOn,
          fileId: input.fileId,
          requestKey: key,
          requestHash: hash,
          createdBy: actor.id,
          createdAt: clock.now(),
        })
        .returning();
      await store.audit(tx, actor, 'commerce.material_certificate.attached', target(row!.id), {
        orderId: order.id,
        lineNos,
        kind: input.kind,
        batch: input.batch,
      });
      return row!;
    });
  }

  async function withdraw(
    sellerOrgId: string,
    orderId: string,
    certificateId: string,
    reason: string,
    actor: Actor,
  ): Promise<void> {
    if (!enabled()) throw off();
    await sellerOrder(sellerOrgId, orderId);
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(c)
        .where(and(eq(c.id, certificateId), eq(c.orderId, orderId)))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such certificate.');
      if (row.withdrawnAt) {
        throw new AppError('CERTIFICATE_WITHDRAWN', 409, 'This certificate was withdrawn.');
      }
      const [checked] = await tx
        .select({ id: k.id })
        .from(k)
        .where(eq(k.certificateId, row.id))
        .limit(1);
      if (checked) {
        throw new AppError(
          'CERTIFICATE_CHECKED',
          409,
          'The buyer checked this certificate; it stays as it was checked.',
        );
      }
      await tx
        .update(c)
        .set({ withdrawnAt: clock.now(), withdrawnBy: actor.id, withdrawReason: reason })
        .where(eq(c.id, row.id));
      await store.audit(tx, actor, 'commerce.material_certificate.withdrawn', target(row.id), {
        orderId,
        reason,
      });
    });
  }

  async function check(
    order: MaterialsOrder,
    certificateId: string,
    input: CheckInput,
    key: string,
    checker: { kind: CheckerKind; orgId: string | null },
    actor: Actor,
  ): Promise<void> {
    if (!enabled()) throw off();
    const batchSeen = input.batchSeen?.trim() ? input.batchSeen.trim() : null;
    const note = input.note?.trim() ? input.note.trim() : null;
    const hash = digest({ orderId: order.id, certificateId, ...input, batchSeen, note });
    const [replay] = await db
      .select()
      .from(k)
      .where(and(eq(k.checkedBy, actor.id), eq(k.requestKey, key)));
    if (replay) {
      if (replay.requestHash !== hash) {
        throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
      }
      return;
    }
    if (!mayCheck(order.status)) {
      throw new AppError(
        'ORDER_INVALID_STATE',
        409,
        'A certificate is checked once the goods have left the seller.',
      );
    }
    const [certificate] = await db
      .select()
      .from(c)
      .where(and(eq(c.id, certificateId), eq(c.orderId, order.id)));
    if (!certificate) throw new AppError('NOT_FOUND', 404, 'No such certificate.');
    if (certificate.withdrawnAt) {
      throw new AppError('CERTIFICATE_WITHDRAWN', 409, 'The seller withdrew this certificate.');
    }
    const verdict = judgeCheck({
      certificateBatch: certificate.batch,
      batchSeen,
      documentSeen: input.documentSeen,
      chosen: input.outcome,
      note,
    });
    if (!verdict.ok) {
      throw new AppError(
        verdict.code,
        422,
        verdict.code === 'CHECK_NO_EVIDENCE'
          ? 'Say what you checked: the batch on the goods or the document.'
          : 'Say what did not match.',
      );
    }
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(k)
        .values({
          id: newId('mcc'),
          certificateId,
          orderId: order.id,
          outcome: verdict.outcome,
          batchSeen,
          documentSeen: input.documentSeen,
          markingSeen: input.markingSeen,
          note,
          checkerKind: checker.kind,
          checkerOrgId: checker.orgId,
          checkedBy: actor.id,
          checkedAt: clock.now(),
          requestKey: key,
          requestHash: hash,
        })
        .returning();
      await store.audit(tx, actor, 'commerce.material_certificate.checked', target(certificateId), {
        orderId: order.id,
        checkId: row!.id,
        outcome: verdict.outcome,
        checkerKind: checker.kind,
      });
    });
  }

  // ---- The gate before goods leave (P4) ----

  /** Refuses goods leaving while a required line has no active certificate (409). */
  async function gate(order: MaterialsOrder, part: readonly PartLine[] | null): Promise<void> {
    if (!enabled()) return;
    const required = await requiredOf(order, part ? part.map((p) => p.lineNo) : undefined);
    if (required.length === 0) return;
    const active = await db
      .select({ lineNos: c.lineNos })
      .from(c)
      .where(and(eq(c.orderId, order.id), isNull(c.withdrawnAt)));
    const missing = missingCertificates(
      required,
      active.map((x) => ({ lineNos: x.lineNos, withdrawn: false })),
    );
    if (missing.length > 0) {
      throw new AppError(
        'CERTIFICATE_REQUIRED',
        409,
        `Attach a test certificate for line${missing.length > 1 ? 's' : ''} ${missing.join(', ')} before the goods leave.`,
        { lineNos: missing },
      );
    }
  }

  // ---- Materials used on a project (P9) ----

  async function materialsUsed(userId: string, projectId: string): Promise<UsedLine[]> {
    const project = await ports.project(projectId);
    if (!project || project.customerId !== userId) {
      throw new AppError('NOT_FOUND', 404, 'No such project.');
    }
    const own = await db
      .select()
      .from(materialsOrders)
      .where(
        and(
          eq(materialsOrders.projectId, projectId),
          eq(materialsOrders.kind, 'project'),
          inArray(materialsOrders.status, [...USED]),
        ),
      )
      .orderBy(desc(materialsOrders.deliveredAt))
      .limit(USED_ORDERS);
    const bought = project.vendorOrgId
      ? (
          await db
            .select({ order: materialsOrders })
            .from(materialsOrders)
            .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
            .where(
              and(
                eq(commerceCheckouts.projectId, projectId),
                eq(commerceCheckouts.buyerOrgId, project.vendorOrgId),
                eq(materialsOrders.kind, 'marketplace'),
                inArray(materialsOrders.status, [...USED]),
              ),
            )
            .orderBy(desc(materialsOrders.deliveredAt))
            .limit(USED_ORDERS)
        ).map((r) => r.order)
      : [];
    const orders = [
      ...own.map((o) => ({ order: o, source: 'own' as const })),
      ...bought.map((o) => ({ order: o, source: 'contractor' as const })),
    ]
      .sort((a, b) => (b.order.deliveredAt?.getTime() ?? 0) - (a.order.deliveredAt?.getTime() ?? 0))
      .slice(0, USED_ORDERS);
    if (orders.length === 0) return [];
    const orderIds = orders.map((o) => o.order.id);
    const [{ certificates, checks }, parts, names, variants] = await Promise.all([
      certificatesOf(orderIds),
      db
        .select({ orderId: commerceOrderDispatches.orderId, lines: commerceOrderDispatches.lines })
        .from(commerceOrderDispatches)
        .where(inArray(commerceOrderDispatches.orderId, orderIds)),
      ports.names([...new Set(orders.map((o) => o.order.sellerOrgId))]),
      ports.variants([...new Set(orders.flatMap((o) => o.order.lines.map((l) => l.variantId)))]),
    ]);
    const brandOf = new Map(variants.map((v) => [v.id, v.brand]));
    const views = await viewsOf(certificates, checks, { kind: 'buyer', userId });
    const viewsById = new Map(views.map((v) => [v.id, v]));
    // One badge read per brand, for the sellers that sold it here.
    const sellersByBrand = new Map<string, Set<string>>();
    for (const { order } of orders) {
      for (const line of order.lines) {
        const brand = brandOf.get(line.variantId);
        if (!brand) continue;
        sellersByBrand.set(brand, (sellersByBrand.get(brand) ?? new Set()).add(order.sellerOrgId));
      }
    }
    const badges = new Map(
      await Promise.all(
        [...sellersByBrand].map(
          async ([brand, sellers]) => [brand, await supply.badges(brand, [...sellers])] as const,
        ),
      ),
    );
    return orders.flatMap(({ order, source }) =>
      order.lines.map((line) => {
        const brand = brandOf.get(line.variantId) ?? '';
        const batches = parts
          .filter((p) => p.orderId === order.id)
          .flatMap((p) => p.lines)
          .filter((l) => l.lineNo === line.lineNo && l.batch)
          .map((l) => l.batch!);
        return {
          orderId: order.id,
          source,
          deliveredAt: order.deliveredAt,
          sellerName: names.get(order.sellerOrgId) ?? '',
          authorised: badges.get(brand)?.get(order.sellerOrgId) ?? null,
          lineNo: line.lineNo,
          description: line.description,
          brand,
          quantity: line.quantity,
          unit: line.unit,
          batches: [...new Set(batches)],
          certificates: certificates
            .filter((x) => x.orderId === order.id && x.lineNos.includes(line.lineNo))
            .map((x) => viewsById.get(x.id)!),
        };
      }),
    );
  }

  // ---- Badges for search and listings (P7) ----

  async function badgesFor(
    productIds: readonly string[],
  ): Promise<{ productId: string; role: BadgeRole; brand: string }[]> {
    if (!enabled() || productIds.length === 0) return [];
    const variantsOf = await ports.variantIdsOf(productIds);
    const variantIds = [...new Set([...variantsOf.values()].flat())];
    if (variantIds.length === 0) return [];
    const [variants, offers] = await Promise.all([
      ports.variants(variantIds),
      db
        .selectDistinct({
          sellerOrgId: commercePriceItems.sellerOrgId,
          variantId: commercePriceItems.variantId,
        })
        .from(commercePriceItems)
        .where(
          and(
            inArray(commercePriceItems.variantId, variantIds),
            eq(commercePriceItems.status, 'active'),
          ),
        ),
    ]);
    const productOf = new Map(variants.map((v) => [v.id, v.productId]));
    const brandOfProduct = new Map(variants.map((v) => [v.productId, v.brand]));
    const sellersOf = new Map<string, Set<string>>();
    for (const o of offers) {
      const productId = productOf.get(o.variantId);
      if (!productId) continue;
      sellersOf.set(productId, (sellersOf.get(productId) ?? new Set()).add(o.sellerOrgId));
    }
    const byBrand = new Map<string, Set<string>>();
    for (const [productId, sellers] of sellersOf) {
      const brand = brandOfProduct.get(productId);
      if (!brand) continue;
      const set = byBrand.get(brand) ?? new Set<string>();
      for (const s of sellers) set.add(s);
      byBrand.set(brand, set);
    }
    const badges = new Map(
      await Promise.all(
        [...byBrand].map(
          async ([brand, sellers]) => [brand, await supply.badges(brand, [...sellers])] as const,
        ),
      ),
    );
    return productIds.flatMap((productId) => {
      const brand = brandOfProduct.get(productId);
      const sellers = sellersOf.get(productId);
      if (!brand || !sellers) return [];
      const roles = [...sellers].flatMap((s) => {
        const role = badges.get(brand)?.get(s);
        return role ? [role] : [];
      });
      const role = strongestBadge(roles);
      return role ? [{ productId, role, brand }] : [];
    });
  }

  return {
    sellerView: async (orgId: string, orderId: string) =>
      orderView(await sellerOrder(orgId, orderId), { kind: 'seller' }),
    personView: async (userId: string, orderId: string) =>
      orderView(await personalOrder(userId, orderId), { kind: 'buyer', userId }),
    businessView: async (orgId: string, orderId: string, userId: string) =>
      orderView(await businessOrder(orgId, orderId), { kind: 'buyer', userId }),
    opsView: async (orderId: string) => orderView(await anyOrder(orderId), { kind: 'staff' }),
    /** FG-11: Ops' queue across orders, by standing. */
    staffQueue: (filter: QueueFilter) => certificateQueue(db, filter),
    attach,
    withdraw,
    personCheck: async (
      orderId: string,
      certificateId: string,
      input: CheckInput,
      key: string,
      actor: Actor,
    ) =>
      check(
        await personalOrder(actor.id, orderId),
        certificateId,
        input,
        key,
        { kind: 'customer', orgId: null },
        actor,
      ),
    businessCheck: async (
      orgId: string,
      orderId: string,
      certificateId: string,
      input: CheckInput,
      key: string,
      actor: Actor,
    ) =>
      check(
        await businessOrder(orgId, orderId),
        certificateId,
        input,
        key,
        { kind: 'business', orgId },
        actor,
      ),
    gate,
    materialsUsed,
    badgesFor,
  };
}

export type MaterialProof = ReturnType<typeof createMaterialProof>;
