// Supplier-funded buyer credit over HTTP (docs/design/supplier-credit.md §4; TD-17).
// The cart asks whether a supplier's credit may be offered; a buying business reads its accounts,
// accepts the terms, asks for an over-limit approval and flags a payment that is not its own; a
// supplier opts in, opens and changes accounts, records and reverses the payments it received and
// decides over-limit approvals; Ops read every account and pause one. Another business's or
// supplier's account answers 404, never 403 (SC7). Nothing here moves money: the buyer pays the
// supplier directly.
import { requirePrincipal } from '@platform/authz';
import {
  IsoDate,
  Paise,
  PositivePaise,
  SignedPaise,
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { CartBuyers } from './cart-buyer';
import { actorOf, Id, Reason, When } from './dto';
import { placeOrgIds, memberOrgIds } from './routes-marketplace';
import {
  CREDIT_ACCOUNT_STATUSES,
  CREDIT_PAYMENT_METHODS,
  type CreditOverLimit,
  type CreditPayment,
} from './schema-supplier-credit';
import type { SupplierCredit } from './supplier-credit';
import type { AccountView, EntryView } from './supplier-credit-accounts';
import { DEDUCTIONS } from './msme-payment-rules';
import type { MsmeDue } from './supplier-credit-msme';
import type { AccountBookStatement } from './supplier-credit-book';
import { BOOK_KINDS, type BookTotals } from './supplier-credit-book-rules';
import { CREDIT_WRITES_PER_HOUR } from './supplier-credit-settings';
import type { Decider } from './supplier-credit-rules';

const BUYER_READ = {
  auth: { permission: 'org:purchases:read', orgScoped: true, kinds: ['user'] },
} as const;
const BUYER_PLACE = {
  auth: { permission: 'org:purchases:place', orgScoped: true, kinds: ['user'] },
} as const;
const BUYER_APPROVE = {
  auth: { permission: 'org:purchases:approve', orgScoped: true, kinds: ['user'] },
} as const;
const SUPPLIER_READ = {
  auth: { permission: 'org:money:read', orgScoped: true, kinds: ['user'] },
} as const;
const SUPPLIER_MANAGE = {
  auth: { permission: 'org:money:manage', orgScoped: true, kinds: ['user'] },
} as const;
const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const OPS_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const OPS_MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const OrgParams = z.object({ orgId: Id('org') });
const AccountParams = OrgParams.extend({ accountId: Id('cca') });

const AccountDto = z.object({
  id: z.string(),
  supplierOrgId: z.string(),
  buyerOrgId: z.string(),
  supplierName: z.string().nullable(),
  buyerName: z.string().nullable(),
  status: z.enum(CREDIT_ACCOUNT_STATUSES),
  limitPaise: Paise,
  termsDays: z.number().int(),
  /** The terms' version: the buyer accepts the one in force (Q7). */
  termsVersion: z.number().int(),
  accepted: z.boolean(),
  acceptedAt: When.nullable(),
  /** D6: what is owed on orders still open; never added to or netted with a lender's line (SC4). */
  exposurePaise: Paise,
  availablePaise: Paise,
  /** What is owed on entries past their due day and not disputed. */
  overduePaise: Paise,
  dueNowPaise: Paise,
  openEntries: z.number().int(),
  /** D9: an overdue entry blocks a new order today. */
  blocked: z.boolean(),
  /** D10: money the supplier recorded that no order has taken yet. */
  unallocatedPaise: Paise,
  pausedReason: z.string().nullable(),
  /** FG-03 (msme-payments.md MP1): the supplier says the days are agreed in writing. */
  writtenAgreement: z.boolean(),
  /** The supplier's Udyam number, null when it gave none. */
  udyamNumber: z.string().nullable(),
  /** MP1: the most days the buyer may be given; null when the MSMED Act's days do not apply. */
  msmeMaxDays: z.number().int().nullable(),
  createdAt: When,
  updatedAt: When,
});

const EntryDto = z.object({
  id: z.string(),
  orderId: z.string(),
  amountPaise: Paise,
  reversedPaise: Paise,
  paidPaise: Paise,
  owedPaise: Paise,
  status: z.enum(['open', 'paid', 'reversed']),
  standing: z.enum(['paid', 'reversed', 'disputed', 'not_due', 'due', 'overdue']),
  deliveredOn: IsoDate.nullable(),
  dueOn: IsoDate.nullable(),
  /** MP2: the order's days, capped for an MSME supplier. */
  termsDays: z.number().int(),
  /** MP2: placed under the MSMED Act's days (the supplier gave a Udyam number). */
  msme: z.boolean(),
  createdAt: When,
});

/** MP5, MP6: an MSME order delivered and not yet paid, with where it stands for income tax. */
const MsmeDueDto = z.object({
  accountId: z.string(),
  entryId: z.string(),
  orderId: z.string(),
  supplierOrgId: z.string(),
  buyerOrgId: z.string(),
  /** The other party's name: the supplier for the buyer, the buyer for the supplier. */
  counterpartyName: z.string().nullable(),
  udyamNumber: z.string(),
  writtenAgreement: z.boolean(),
  termsDays: z.number().int(),
  owedPaise: Paise,
  deliveredOn: IsoDate,
  /** The MSMED Act's day: the last day it may be paid on time. */
  dueOn: IsoDate,
  standing: z.enum(['paid', 'reversed', 'disputed', 'not_due', 'due', 'overdue']),
  daysPastDue: z.number().int(),
  deduction: z
    .enum(DEDUCTIONS)
    .describe(
      's.43B(h): in_time, paid by its due day it is the purchase year’s expense; late, past it but the year has not ended; moved, the year ended unpaid, so it is an expense only of the year it is paid in',
    ),
  /** The financial year the goods were accepted in, `2026-27`, and its last day. */
  purchaseYear: z.string(),
  yearEndsOn: IsoDate,
});

const msmeDueOut = (d: MsmeDue): z.infer<typeof MsmeDueDto> => ({
  ...d,
  owedPaise: String(d.owedPaise),
});

const PaymentDto = z.object({
  id: z.string(),
  amountPaise: Paise,
  receivedOn: IsoDate,
  method: z.enum(CREDIT_PAYMENT_METHODS),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  allocations: z.array(z.object({ entryId: z.string(), paise: Paise })),
  unallocatedPaise: Paise,
  status: z.enum(['recorded', 'reversed']),
  reverseReason: z.string().nullable(),
  /** The buyer's "this is not ours" (D10). */
  flaggedAt: When.nullable(),
  flagNote: z.string().nullable(),
  createdAt: When,
});

const OverLimitDto = z.object({
  id: z.string(),
  amountPaise: Paise,
  status: z.enum(['asked', 'approved', 'refused', 'used', 'expired', 'withdrawn']),
  note: z.string().nullable(),
  decisionReason: z.string().nullable(),
  expiresAt: When.nullable(),
  createdAt: When,
});

const DetailDto = z.object({
  account: AccountDto,
  entries: z.array(EntryDto),
  payments: z.array(PaymentDto),
  /** The approvals waiting or usable. */
  overLimits: z.array(OverLimitDto),
});

const CartCreditDto = z.object({
  status: z.enum([
    'off',
    'no_business',
    'not_allowed',
    'several_suppliers',
    'no_account',
    'paused',
    'terms',
    'overdue',
    'ready',
  ]),
  supplierOrgId: z.string().nullable(),
  accountId: z.string().nullable(),
  limitPaise: Paise.nullable(),
  availablePaise: Paise.nullable(),
  termsDays: z.number().int().nullable(),
  /** D7: whether the supplier decides an order over the limit at all. */
  mayAsk: z.boolean(),
});

/** §12: each kind's signed total: drawn and a reversed payment add, given back and paid take away. */
export const BookTotalsDto = z.object(
  Object.fromEntries(BOOK_KINDS.map((k) => [k, SignedPaise])) as Record<
    (typeof BOOK_KINDS)[number],
    typeof SignedPaise
  >,
);

export const bookTotalsOut = (t: BookTotals): z.infer<typeof BookTotalsDto> =>
  Object.fromEntries(BOOK_KINDS.map((k) => [k, String(t[k])])) as z.infer<typeof BookTotalsDto>;

const StatementQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});

/** §12, CB2: the account's credit book over a period, each line with the balance after it. */
const BookStatementDto = z.object({
  account: AccountDto,
  from: IsoDate,
  to: IsoDate,
  /** What the buyer owed the supplier when the period began; below zero, the buyer paid ahead. */
  openingPaise: SignedPaise,
  totals: BookTotalsDto,
  /** opening + every total. */
  closingPaise: SignedPaise,
  lines: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(BOOK_KINDS),
      amountPaise: SignedPaise,
      /** What the buyer owed after this line. */
      balancePaise: SignedPaise,
      occurredAt: When,
      /** When it was written: a payment is dated the day it was received. */
      postedAt: When,
      orderId: z.string().nullable(),
      paymentId: z.string().nullable(),
      ref: z.string(),
    }),
  ),
  linesOmitted: z.number().int(),
});

const bookStatementOut = (s: AccountBookStatement): z.infer<typeof BookStatementDto> => ({
  account: accountOut(s.account),
  from: s.from,
  to: s.to,
  openingPaise: String(s.openingPaise),
  totals: bookTotalsOut(s.totals),
  closingPaise: String(s.closingPaise),
  lines: s.lines.map((l) => ({
    id: l.id,
    kind: l.kind,
    amountPaise: String(l.amountPaise),
    balancePaise: String(l.balancePaise),
    occurredAt: l.occurredAt.toISOString(),
    postedAt: l.postedAt.toISOString(),
    orderId: l.orderId,
    paymentId: l.paymentId,
    ref: l.ref,
  })),
  linesOmitted: s.linesOmitted,
});

const str = (n: bigint | null) => (n === null ? null : String(n));
const iso = (d: Date | null) => d?.toISOString() ?? null;

const accountOut = (a: AccountView): z.infer<typeof AccountDto> => ({
  id: a.id,
  supplierOrgId: a.supplierOrgId,
  buyerOrgId: a.buyerOrgId,
  supplierName: a.supplierName,
  buyerName: a.buyerName,
  status: a.status,
  limitPaise: String(a.limitPaise),
  termsDays: a.termsDays,
  termsVersion: a.termsVersion,
  accepted: a.accepted,
  acceptedAt: iso(a.acceptedAt),
  exposurePaise: String(a.exposurePaise),
  availablePaise: String(a.availablePaise),
  overduePaise: String(a.overduePaise),
  dueNowPaise: String(a.dueNowPaise),
  openEntries: a.openEntries,
  blocked: a.blocked,
  unallocatedPaise: String(a.unallocatedPaise),
  pausedReason: a.pausedReason,
  writtenAgreement: a.writtenAgreement,
  udyamNumber: a.udyamNumber,
  msmeMaxDays: a.msmeMaxDays,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
});

const entryOut = (e: EntryView): z.infer<typeof EntryDto> => ({
  id: e.id,
  orderId: e.orderId,
  amountPaise: String(e.amountPaise),
  reversedPaise: String(e.reversedPaise),
  paidPaise: String(e.paidPaise),
  owedPaise: String(e.owedPaise),
  status: e.status,
  standing: e.standing,
  deliveredOn: e.deliveredOn,
  dueOn: e.dueOn,
  termsDays: e.termsDays,
  msme: e.msme,
  createdAt: e.createdAt.toISOString(),
});

const paymentOut = (p: CreditPayment): z.infer<typeof PaymentDto> => ({
  id: p.id,
  amountPaise: String(p.amountPaise),
  receivedOn: p.receivedOn,
  method: p.method,
  reference: p.reference,
  note: p.note,
  allocations: p.allocations,
  unallocatedPaise: String(p.unallocatedPaise),
  status: p.status,
  reverseReason: p.reverseReason,
  flaggedAt: iso(p.flaggedAt),
  flagNote: p.flagNote,
  createdAt: p.createdAt.toISOString(),
});

const overLimitOut = (o: CreditOverLimit, now: Date): z.infer<typeof OverLimitDto> => ({
  id: o.id,
  amountPaise: String(o.amountPaise),
  // An approval past its hours is expired, whatever its row still says.
  status:
    o.status === 'approved' && o.expiresAt !== null && o.expiresAt <= now ? 'expired' : o.status,
  note: o.note,
  decisionReason: o.decisionReason,
  expiresAt: iso(o.expiresAt),
  createdAt: o.createdAt.toISOString(),
});

/** What the signed-in member of the supplier is, for deciding an over-limit approval (D7, Q6). */
function deciderOf(request: FastifyRequest, orgId: string): Decider {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') return { isOwner: false, canManageMoney: false };
  const role = principal.memberships.find((m) => m.orgId === orgId)?.role;
  return {
    isOwner: role === 'owner',
    canManageMoney: principal.permissions.includes('org:money:manage'),
  };
}

export function registerSupplierCreditRoutes(
  app: ZodApp,
  deps: {
    credit: SupplierCredit;
    buyers: Pick<CartBuyers, 'current'>;
    settings: SettingsReader;
    now: () => Date;
  },
): void {
  const { credit, buyers, settings } = deps;
  /** A person's changes to credit accounts an hour, in force at the request (D10). */
  const rateLimit = {
    max: () => settings.at(CREDIT_WRITES_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `supplier-credit:${principal.userId}` : request.ip;
    },
  };
  const detailOut = (d: Awaited<ReturnType<SupplierCredit['accounts']['detail']>>) => ({
    account: accountOut(d.account),
    entries: d.entries.map(entryOut),
    payments: d.payments.map(paymentOut),
    overLimits: d.overLimits.map((o) => overLimitOut(o, deps.now())),
  });

  // ---- the cart ----

  app.get(
    '/v1/cart/supplier-credit',
    {
      config: USER,
      schema: { operationId: 'myCartSupplierCredit', tags, response: { 200: CartCreditDto } },
    },
    // D4: for the business the cart is bought for; one of its suppliers' accounts, or why not.
    async (request) => {
      const customerId = actorOf(request).id;
      const { buyer } = await buyers.current(customerId, memberOrgIds(request));
      const at = await credit.availability({
        customerId,
        buyerOrgId: buyer?.orgId ?? null,
        canPlace: buyer !== null && placeOrgIds(request).includes(buyer.orgId),
      });
      return {
        ...at,
        limitPaise: str(at.limitPaise),
        availablePaise: str(at.availablePaise),
      };
    },
  );

  // ---- the buying business ----

  app.get(
    '/v1/orgs/:orgId/supplier-credit',
    {
      config: BUYER_READ,
      schema: {
        operationId: 'myBusinessSupplierCredit',
        tags,
        params: OrgParams,
        response: { 200: z.object({ accounts: z.array(AccountDto) }) },
      },
    },
    async (request) => ({
      accounts: (await credit.accounts.listFor({ kind: 'buyer', orgId: request.params.orgId })).map(
        accountOut,
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/supplier-credit/msme-dues',
    {
      config: BUYER_READ,
      schema: {
        operationId: 'myBusinessMsmeDues',
        tags,
        params: OrgParams,
        response: { 200: z.object({ dues: z.array(MsmeDueDto) }) },
      },
    },
    // FG-03 MP5: what the business owes its MSME suppliers on credit, soonest due first.
    async (request) => ({
      dues: (await credit.msmeDues.list({ kind: 'buyer', orgId: request.params.orgId })).map(
        msmeDueOut,
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/supplier-credit/:accountId',
    {
      config: BUYER_READ,
      schema: {
        operationId: 'myBusinessSupplierCreditAccount',
        tags,
        params: AccountParams,
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await credit.accounts.detail(request.params.accountId, {
          kind: 'buyer',
          orgId: request.params.orgId,
        }),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/supplier-credit/:accountId/statement',
    {
      config: BUYER_READ,
      schema: {
        operationId: 'myBusinessSupplierCreditStatement',
        tags,
        params: AccountParams,
        querystring: StatementQuery,
        response: { 200: BookStatementDto },
      },
    },
    // §12: what the business owed the supplier over a month or a range of days (CB2, CB6).
    async (request) =>
      bookStatementOut(
        await credit.book.statement(
          request.params.accountId,
          { kind: 'buyer', orgId: request.params.orgId },
          credit.book.period(request.query),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/supplier-credit/:accountId/accept',
    {
      config: { ...BUYER_PLACE, rateLimit },
      schema: {
        operationId: 'acceptSupplierCreditTerms',
        tags,
        params: AccountParams,
        response: { 200: AccountDto },
      },
    },
    // Q7: the limit and days now in force, accepted once, and again when they change.
    async (request) =>
      accountOut(
        await credit.accounts.accept(
          request.params.orgId,
          request.params.accountId,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/supplier-credit/:accountId/over-limit',
    {
      config: { ...BUYER_PLACE, rateLimit },
      schema: {
        operationId: 'askSupplierCreditOverLimit',
        tags,
        params: AccountParams,
        body: z.object({
          /** The cart's amount: the approval lets one checkout of at most this through. */
          amountPaise: PositivePaise,
          note: z.string().trim().min(3).max(500).optional(),
        }),
        response: { 201: OverLimitDto },
      },
    },
    // D7, SC5: the supplier's approval, asked by the buyer; not the business's own (TD-05).
    async (request, reply) => {
      const row = await credit.overLimits.ask(
        request.params.orgId,
        request.params.accountId,
        BigInt(request.body.amountPaise),
        request.body.note ?? null,
        actorOf(request),
      );
      return reply.code(201).send(overLimitOut(row, deps.now()));
    },
  );

  app.post(
    '/v1/orgs/:orgId/supplier-credit/:accountId/over-limit/:id/withdraw',
    {
      config: { ...BUYER_PLACE, rateLimit },
      schema: {
        operationId: 'withdrawSupplierCreditOverLimit',
        tags,
        params: AccountParams.extend({ id: Id('cco') }),
        response: { 200: OverLimitDto },
      },
    },
    async (request) =>
      overLimitOut(
        await credit.overLimits.withdraw(
          request.params.orgId,
          request.params.accountId,
          request.params.id,
          actorOf(request),
        ),
        deps.now(),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/supplier-credit/:accountId/payments/:paymentId/flag',
    {
      config: { ...BUYER_APPROVE, rateLimit },
      schema: {
        operationId: 'flagSupplierCreditPayment',
        tags,
        params: AccountParams.extend({ paymentId: Id('ccp') }),
        body: z.object({ note: Reason }),
        response: { 200: PaymentDto },
      },
    },
    // D10: "this is not ours": a note to the supplier; nothing changes by itself.
    async (request) =>
      paymentOut(
        await credit.ledger.flag(
          request.params.orgId,
          request.params.accountId,
          request.params.paymentId,
          request.body.note,
          actorOf(request),
        ),
      ),
  );

  // ---- the supplier ----

  app.get(
    '/v1/orgs/:orgId/credit-accounts',
    {
      config: SUPPLIER_READ,
      schema: {
        operationId: 'sellerCreditAccounts',
        tags,
        params: OrgParams,
        response: { 200: z.object({ offered: z.boolean(), accounts: z.array(AccountDto) }) },
      },
    },
    async (request) => ({
      offered: (await credit.accounts.offered(request.params.orgId)).offered,
      accounts: (
        await credit.accounts.listFor({ kind: 'supplier', orgId: request.params.orgId })
      ).map(accountOut),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/credit-accounts/msme-dues',
    {
      config: SUPPLIER_READ,
      schema: {
        operationId: 'sellerMsmeDues',
        tags,
        params: OrgParams,
        response: { 200: z.object({ dues: z.array(MsmeDueDto) }) },
      },
    },
    // FG-03 MP6: what buyers owe this MSME supplier on credit, soonest due first.
    async (request) => ({
      dues: (await credit.msmeDues.list({ kind: 'supplier', orgId: request.params.orgId })).map(
        msmeDueOut,
      ),
    }),
  );

  app.put(
    '/v1/orgs/:orgId/credit-offer',
    {
      config: { ...SUPPLIER_MANAGE, rateLimit },
      schema: {
        operationId: 'setSellerCreditOffer',
        tags,
        params: OrgParams,
        body: z.object({ offered: z.boolean() }),
        response: { 200: z.object({ offered: z.boolean() }) },
      },
    },
    // D3: the supplier's own switch; off until it opts in.
    async (request) => {
      const row = await credit.accounts.setOffered(
        request.params.orgId,
        request.body.offered,
        actorOf(request),
      );
      return { offered: row.offered };
    },
  );

  app.get(
    '/v1/orgs/:orgId/credit-accounts/:accountId',
    {
      config: SUPPLIER_READ,
      schema: {
        operationId: 'sellerCreditAccount',
        tags,
        params: AccountParams,
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await credit.accounts.detail(request.params.accountId, {
          kind: 'supplier',
          orgId: request.params.orgId,
        }),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/credit-accounts/:accountId/statement',
    {
      config: SUPPLIER_READ,
      schema: {
        operationId: 'sellerCreditAccountStatement',
        tags,
        params: AccountParams,
        querystring: StatementQuery,
        response: { 200: BookStatementDto },
      },
    },
    // §12: what the buyer owed the supplier over a month or a range of days (CB2, CB6).
    async (request) =>
      bookStatementOut(
        await credit.book.statement(
          request.params.accountId,
          { kind: 'supplier', orgId: request.params.orgId },
          credit.book.period(request.query),
        ),
      ),
  );

  app.put(
    '/v1/orgs/:orgId/credit-accounts/:buyerOrgId',
    {
      config: { ...SUPPLIER_MANAGE, rateLimit },
      schema: {
        operationId: 'putSellerCreditAccount',
        tags,
        params: OrgParams.extend({ buyerOrgId: Id('org') }),
        body: z
          .object({
            limitPaise: PositivePaise.optional(),
            termsDays: z.number().int().min(1).max(180).optional(),
            status: z.enum(['active', 'paused', 'closed']).optional(),
            pausedReason: Reason.optional(),
            /** FG-03 MP1: the days are agreed with the buyer in writing; a change of terms. */
            writtenAgreement: z.boolean().optional(),
          })
          .refine((b) => Object.keys(b).length > 0, 'give something to set'),
        response: { 200: AccountDto },
      },
    },
    // D2, D3: opens the account for a verified business or changes it; audited with before and after.
    async (request) =>
      accountOut(
        await credit.accounts.put(
          request.params.orgId,
          request.params.buyerOrgId,
          {
            limitPaise:
              request.body.limitPaise === undefined ? undefined : BigInt(request.body.limitPaise),
            termsDays: request.body.termsDays,
            status: request.body.status,
            pausedReason: request.body.pausedReason,
            writtenAgreement: request.body.writtenAgreement,
          },

          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/credit-accounts/:accountId/payments',
    {
      config: { ...SUPPLIER_MANAGE, rateLimit },
      schema: {
        operationId: 'recordSellerCreditPayment',
        tags,
        params: AccountParams,
        headers: IdempotencyHeaders,
        body: z.object({
          amountPaise: PositivePaise,
          receivedOn: IsoDate,
          method: z.enum(CREDIT_PAYMENT_METHODS),
          reference: z.string().trim().min(1).max(120).optional(),
          note: z.string().trim().min(1).max(500).optional(),
          /** The orders it pays and how much each takes; without it, the oldest due first. */
          allocateTo: z
            .array(z.object({ entryId: Id('cce'), paise: PositivePaise }))
            .min(1)
            .max(100)
            .optional(),
        }),
        response: { 201: PaymentDto },
      },
    },
    // D10: the supplier's word on money that moved outside the platform; the key replays it.
    async (request, reply) => {
      const requestKey = idempotencyKeyOf(request);
      if (!requestKey || requestKey.length > 80) {
        throw new AppError(
          'IDEMPOTENCY_KEY_REQUIRED',
          400,
          'Send an Idempotency-Key of at most 80 characters with a payment.',
        );
      }
      const row = await credit.ledger.record(
        request.params.orgId,
        request.params.accountId,
        {
          amountPaise: BigInt(request.body.amountPaise),
          receivedOn: request.body.receivedOn,
          method: request.body.method,
          reference: request.body.reference ?? null,
          note: request.body.note ?? null,
          named: request.body.allocateTo?.map((a) => ({
            entryId: a.entryId,
            paise: BigInt(a.paise),
          })),
          requestKey,
        },
        actorOf(request),
      );
      return reply.code(201).send(paymentOut(row));
    },
  );

  app.post(
    '/v1/orgs/:orgId/credit-accounts/:accountId/payments/:paymentId/reverse',
    {
      config: { ...SUPPLIER_MANAGE, rateLimit },
      schema: {
        operationId: 'reverseSellerCreditPayment',
        tags,
        params: AccountParams.extend({ paymentId: Id('ccp') }),
        body: z.object({ reason: Reason }),
        response: { 200: PaymentDto },
      },
    },
    async (request) =>
      paymentOut(
        await credit.ledger.reverse(
          request.params.orgId,
          request.params.accountId,
          request.params.paymentId,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/credit-accounts/:accountId/over-limit/:id/decide',
    {
      // Any member who reads the supplier's money may reach it; whom the supplier's setting names
      // may decide (D7, Q6), and the service answers 403 to the others.
      config: { ...SUPPLIER_READ, rateLimit },
      schema: {
        operationId: 'decideSellerCreditOverLimit',
        tags,
        params: AccountParams.extend({ id: Id('cco') }),
        body: z.object({ approve: z.boolean(), reason: Reason.optional() }),
        response: { 200: OverLimitDto },
      },
    },
    async (request) =>
      overLimitOut(
        await credit.overLimits.decide(
          request.params.orgId,
          request.params.accountId,
          request.params.id,
          { approve: request.body.approve, reason: request.body.reason ?? null },
          deciderOf(request, request.params.orgId),
          actorOf(request),
        ),
        deps.now(),
      ),
  );

  // ---- Ops ----

  app.get(
    '/admin/supplier-credit',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminSupplierCreditAccounts',
        tags,
        querystring: z.object({ status: z.enum(CREDIT_ACCOUNT_STATUSES).optional() }),
        response: { 200: z.object({ accounts: z.array(AccountDto) }) },
      },
    },
    async (request) => ({
      accounts: (await credit.accounts.listForOps(request.query.status)).map(accountOut),
    }),
  );

  app.get(
    '/admin/supplier-credit/:accountId',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminSupplierCreditAccount',
        tags,
        params: z.object({ accountId: Id('cca') }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(await credit.accounts.detail(request.params.accountId, { kind: 'ops' })),
  );

  app.get(
    '/admin/supplier-credit/:accountId/statement',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminSupplierCreditStatement',
        tags,
        params: z.object({ accountId: Id('cca') }),
        querystring: StatementQuery,
        response: { 200: BookStatementDto },
      },
    },
    // D15, §12: Ops read the book as its parties do.
    async (request) =>
      bookStatementOut(
        await credit.book.statement(
          request.params.accountId,
          { kind: 'ops' },
          credit.book.period(request.query),
        ),
      ),
  );

  app.post(
    '/admin/supplier-credit/:accountId/pause',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'adminPauseSupplierCreditAccount',
        tags,
        params: z.object({ accountId: Id('cca') }),
        body: z.object({ reason: Reason }),
        response: { 200: AccountDto },
      },
    },
    // D15: Ops pause with a reason; the supplier cannot lift it. They never change a limit or
    // record a payment.
    async (request) =>
      accountOut(
        await credit.accounts.pauseByOps(
          request.params.accountId,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/admin/supplier-credit/:accountId/resume',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'adminResumeSupplierCreditAccount',
        tags,
        params: z.object({ accountId: Id('cca') }),
        response: { 200: AccountDto },
      },
    },
    // D15: Ops lift the pause they made.
    async (request) =>
      accountOut(await credit.accounts.resumeByOps(request.params.accountId, actorOf(request))),
  );
}
