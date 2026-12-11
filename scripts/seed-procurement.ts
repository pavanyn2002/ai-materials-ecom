// `pnpm seed:procurement`: TEST DATA for a developer's stack (scripts/seed-procurement-data.ts
// says what). Run after `pnpm db:reset`, `pnpm dev` and `pnpm smoke`, as `pnpm load:setup` is.
//
// It plays every actor through the services' own endpoints, as the smoke run does, so each order
// passes the real checks (payment, acceptance, dispatch, receipt, invoice match, payout). The
// services only run at today's date, so the orders are then moved back in time in the local
// database (`core_api` rows only, by whole days, triggers off, as `startNow` in rehearsal-kit.ts).
//
// Refused unless everything is on this machine and nothing says production (`seedRefusal`).
// Rerunnable: what exists is found again by name, slug or label; `.local/seed-procurement.json`
// remembers which orders are made and moved, and is dropped when the database was reset.
// One order failing does not stop the run: the summary lists what did not reach its state.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { localAdminUrl, port, ROOT } from './local-env';
import {
  APPROVAL_BUYER,
  BUYERS,
  CATEGORIES,
  CITY,
  PENDING_APPROVALS,
  planOrders,
  pricePaise,
  PRODUCTS,
  RFQS,
  seedRefusal,
  STATE,
  SUPPLIERS,
  type CategoryKey,
  type PlannedOrder,
  type SeedBuyer,
  type SeedProduct,
  type SeedRfq,
  type SeedSupplier,
} from './seed-procurement-data';
import { check, eventually, sleep, step } from './smoke-kit';

const NAME = 'seed:procurement';
const STATE_FILE = `${ROOT}/.local/seed-procurement.json`;
const SESSIONS = `${ROOT}/.local/e2e-sessions`;
const CONTACT = { name: 'Site Desk (TEST)', phone: '9845012345' };
const DAY = 86_400_000;

function stop(why: string): never {
  process.stderr.write(`${NAME}: ${why}\n`);
  process.exit(2);
}

// 1. Refuse anything that is not a developer's own stack, before any request is sent.
if (!existsSync(`${ROOT}/.local/env.json`) || !existsSync(`${ROOT}/.local/seed.json`)) {
  stop('run `pnpm db:reset`, `pnpm dev` and `pnpm smoke` first.');
}
type Env = Record<string, Record<string, string> | undefined>;
const env = JSON.parse(readFileSync(`${ROOT}/.local/env.json`, 'utf8')) as Env;
const IDENTITY = env['ops']?.['IDENTITY_URL'] ?? 'http://localhost:4001';
const CORE_API = env['ops']?.['CORE_API_URL'] ?? 'http://localhost:4002';
const PAYMENTS = env['ops']?.['PAYMENTS_URL'] ?? 'http://localhost:4004';
const DATABASE =
  process.env['ADMIN_DATABASE_URL'] ??
  `postgres://postgres:postgres@localhost:${port('POSTGRES_PORT', 5432)}/app`;
const refusal =
  seedRefusal({ NODE_ENV: process.env['NODE_ENV'], APP_ENV: process.env['APP_ENV'] }, [
    IDENTITY,
    CORE_API,
    PAYMENTS,
    DATABASE,
  ]) ??
  seedRefusal(
    { NODE_ENV: env['core-api']?.['NODE_ENV'], APP_ENV: env['core-api']?.['APP_ENV'] },
    [],
  );
if (refusal) stop(`refused (${refusal}). It makes test data on a developer's stack only.`);

// The stack's helpers read `.local/env.json` when loaded, so they load after the refusal.
const kit = await import('./rehearsal-kit');
const { onboardSeller, approveCategory, catalogueImage } = await import('./smoke-materials');
type Payments = ReturnType<typeof kit.paymentsApi>;

// 2. Plain HTTP for the seed's own calls: one helper, the service's answer or its error code.
interface Answer {
  status: number;
  ok: boolean;
  /** The service's JSON, read field by field below. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  code: string | undefined;
}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function call(
  base: string,
  token: string,
  method: Method,
  path: string,
  body?: unknown,
  idempotencyKey?: string,
): Promise<Answer> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  const data = parsed(text);
  const code = (data as { error?: { code?: string } } | null)?.error?.code;
  return { status: res.status, ok: res.ok, data, code };
}
/** A response body as JSON, or its first characters when it is not JSON. */
function parsed(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 200) };
  }
}
const core = (token: string) => (method: Method, path: string, body?: unknown, key?: string) =>
  call(CORE_API, token, method, path, body, key);
const identity = (token: string) => (method: Method, path: string, body?: unknown) =>
  call(IDENTITY, token, method, path, body);
type Api = ReturnType<typeof core>;

/** An Idempotency-Key from a name: letters, digits and hyphens only, as the services accept. */
const keyOf = (prefix: string, name: string) =>
  `${prefix}-${name}`.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 128);

const brief = (value: unknown) => (JSON.stringify(value) ?? '').slice(0, 400);

/** The answer's data, or the step fails saying what the service refused. */
function must(answer: Answer, what: string) {
  check(answer.ok, `${what}: HTTP ${answer.status} ${brief(answer.data)}`);
  return answer.data;
}

const istDay = (offsetDays = 0) =>
  new Date(Date.now() + 330 * 60_000 + offsetDays * DAY).toISOString().slice(0, 10);

// 3. What is already made, so a rerun makes only what is missing.
interface MadeOrder {
  checkoutId: string;
  orderId: string;
  /** Its story was played to the end. */
  done: boolean;
  /** Its rows were moved back in time. */
  shifted: boolean;
}
interface SeedState {
  orders: Record<string, MadeOrder>;
  commission: Record<string, boolean>;
  rfqs: Record<string, string>;
  approvals: Record<string, boolean>;
}
const EMPTY: SeedState = { orders: {}, commission: {}, rfqs: {}, approvals: {} };
let state: SeedState = existsSync(STATE_FILE)
  ? { ...EMPTY, ...(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Partial<SeedState>) }
  : EMPTY;
const remember = (change: Partial<SeedState>) => {
  state = { ...state, ...change };
  mkdirSync(`${ROOT}/.local`, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
};
const rememberOrder = (label: string, order: MadeOrder) =>
  remember({ orders: { ...state.orders, [label]: order } });

/** A session for `email`, kept beside the e2e suite's and reused while Identity knows it. */
async function session(email: string): Promise<string> {
  const file = `${SESSIONS}/${email}.txt`;
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (saved && (await identity(saved)('GET', '/v1/me')).ok) return saved;
  const { sessionToken } = await kit.otpSession(email);
  mkdirSync(SESSIONS, { recursive: true });
  writeFileSync(file, sessionToken);
  return sessionToken;
}

/** The person's organisation of that name, made if missing, and made active. */
async function organisation(
  token: string,
  kind: 'trade_buyer' | 'seller',
  displayName: string,
  legalName: string,
): Promise<string> {
  const me = must(await identity(token)('GET', '/v1/me'), `who ${displayName}'s owner is`);
  const found = (me.organisations as { id: string; displayName: string }[]).find(
    (o) => o.displayName === displayName,
  );
  const orgId =
    found?.id ??
    (must(
      await identity(token)('POST', '/v1/orgs', { kind, displayName, legalName }),
      `organisation ${displayName}`,
    ).id as string);
  if (me.activeOrgId !== orgId) {
    must(await identity(token)('POST', '/v1/me/active-org', { orgId }), `${displayName} active`);
  }
  return orgId;
}

interface Catalogue {
  categoryIds: Map<CategoryKey, string>;
  /** By SKU. */
  variantIds: Map<string, string>;
  skuOf: Map<string, string>;
}

// 4. The catalogue: GST rates, categories and products, upserted by slug and published.
async function catalogue(staff: Api, staffToken: string): Promise<Catalogue> {
  const now = new Date().toISOString();
  const categoryIds = new Map<CategoryKey, string>();
  const listed = must(await staff('GET', '/admin/catalogue/categories'), 'categories');
  for (const key of Object.keys(CATEGORIES) as CategoryKey[]) {
    const category = CATEGORIES[key];
    // A rate already in force for the code is refused: the rate there stays.
    await staff('POST', '/admin/pricing/tax-rates', {
      code: category.hsn,
      rateBps: category.gstBps,
      effectiveFrom: now,
    });
    const found = (listed.categories as { id: string; slug: string }[]).find(
      (c) => c.slug === category.slug,
    );
    const id =
      found?.id ??
      (must(
        await staff('POST', '/admin/catalogue/categories', {
          slug: category.slug,
          name: category.name,
        }),
        `category ${category.slug}`,
      ).id as string);
    categoryIds.set(key, id);
  }
  // One stand-in photo for every product (the smoke run's drawing of a bag): test data.
  const photo = await catalogueImage(kit.coreApi(staffToken), 'Tile adhesive, 20 kg');
  const variantIds = new Map<string, string>();
  const BATCH = 10;
  for (let from = 0; from < PRODUCTS.length; from += BATCH) {
    const batch = PRODUCTS.slice(from, from + BATCH);
    const imported = must(
      await staff('POST', '/admin/catalogue/import', {
        dryRun: false,
        products: batch.map((p) => ({
          categoryId: categoryIds.get(p.category),
          slug: p.slug,
          title: p.title,
          brand: p.brand,
          description: p.description,
          hsn: CATEGORIES[p.category].hsn,
          attributes: {},
          imageIds: [photo],
          variants: [{ sku: p.sku, attributes: {} }],
        })),
      }),
      'catalogue import',
    );
    const results = imported.results as { productId?: string; error?: unknown }[];
    for (const [i, result] of results.entries()) {
      const product = batch[i]!;
      check(result.productId && !result.error, `import ${product.slug}: ${brief(result)}`);
      const at = `/admin/catalogue/products/${result.productId}`;
      const detail = must(await staff('GET', at), `product ${product.slug}`).product;
      if (detail.status !== 'active') {
        must(
          await staff('POST', `${at}/status`, { status: 'active' }),
          `publishing ${product.slug}`,
        );
      }
      variantIds.set(product.sku, detail.variants[0].id as string);
    }
  }
  step(`catalogue: ${PRODUCTS.length} test products in ${categoryIds.size} categories`);
  const skuOf = new Map([...variantIds].map(([sku, variantId]) => [variantId, sku]));
  return { categoryIds, variantIds, skuOf };
}

interface Supplier {
  seed: SeedSupplier;
  token: string;
  orgId: string;
  api: Api;
  /** Its city-wide offer (its own delivery) of each SKU it sells: what the orders buy. */
  offers: Map<string, string>;
}

// 5. A supplier: onboarded by Ops, approved for its categories, priced in the city (its own
// delivery, so it dispatches and delivers itself) and from its warehouse with its lead time.
async function supplier(
  seed: SeedSupplier,
  staffToken: string,
  made: Catalogue,
  payments: Payments,
): Promise<Supplier> {
  const staff = core(staffToken);
  const token = await session(seed.email);
  const orgId = await organisation(token, 'seller', seed.displayName, seed.legalName);
  const api = core(token);
  const onboarding = {
    ops: kit.coreApi(staffToken),
    seller: kit.coreApi(token),
    sellerOrgId: orgId,
    payments,
    aggregator: kit.aggregator,
  } as unknown as Parameters<typeof onboardSeller>[0];
  await onboardSeller(onboarding, {
    legalName: seed.legalName,
    pan: seed.pan,
    gstin: seed.gstin,
    line1: seed.line1,
    pincode: seed.pincode,
    email: seed.email,
    accountNumber: seed.accountNumber,
    careEmail: seed.email,
  });
  for (const key of seed.categories) {
    await approveCategory(onboarding, made.categoryIds.get(key)!);
  }
  const range = PRODUCTS.filter((p) => seed.categories.includes(p.category));
  must(
    await staff('PUT', '/admin/commerce/price-list', {
      sellerOrgId: orgId,
      city: CITY,
      items: range.map((p) => ({
        variantId: made.variantIds.get(p.sku),
        pricePaise: pricePaise(p, seed),
        unit: p.unit,
      })),
    }),
    `${seed.key} price list`,
  );
  if (!state.commission[orgId]) {
    // A pricing rule is added after a preview of the very same rule (adaptability.md §10.2).
    const commission = {
      kind: 'commission',
      scope: `party:${orgId}`,
      rateBps: 300,
      effectiveFrom: new Date().toISOString(),
    };
    must(
      await staff('POST', '/admin/customise/previews', { pricingRules: [commission] }),
      `${seed.key} commission preview`,
    );
    must(await staff('POST', '/admin/pricing/rules', commission), `${seed.key} commission`);
    remember({ commission: { ...state.commission, [orgId]: true } });
  }
  // Its warehouse, and from it the same range at the same price with its lead time.
  const locations = `/v1/orgs/${orgId}/locations`;
  const opened = await api('POST', locations, {
    code: seed.locationCode,
    name: `${seed.locationCode} yard (TEST)`,
    line1: seed.line1,
    city: CITY,
    stateCode: STATE,
    pincode: seed.pincode,
    pickupContact: { name: 'Dispatch desk (TEST)', phone: '9876543210' },
  });
  const existing = opened.ok
    ? []
    : (must(await api('GET', locations), `${seed.key} locations`).locations as {
        id: string;
        code: string;
      }[]);
  const locationId: string | undefined = opened.ok
    ? (opened.data.id as string)
    : existing.find((l) => l.code === seed.locationCode)?.id;
  check(locationId, `${seed.key} warehouse: ${brief(opened.data)}`);
  for (const p of range) {
    must(
      await api('PUT', `/v1/orgs/${orgId}/offers`, {
        variantId: made.variantIds.get(p.sku),
        locationId,
        pricePaise: pricePaise(p, seed),
        unit: p.unit,
        leadDays: seed.leadDays,
      }),
      `${seed.key} offer of ${p.sku}`,
    );
  }
  const listed = must(await api('GET', `/v1/orgs/${orgId}/offers`), `${seed.key} offers`);
  const offers = new Map<string, string>();
  for (const o of listed.offers as { id: string; variantId: string; locationId: string | null }[]) {
    const sku = made.skuOf.get(o.variantId);
    if (sku && !o.locationId) offers.set(sku, o.id);
  }
  check(offers.size === range.length, `${seed.key}: ${offers.size} of ${range.length} city offers`);
  step(`${seed.displayName}: ${range.length} products, ${seed.leadDays} day lead time`);
  return { seed, token, orgId, api, offers };
}

interface Buyer {
  seed: SeedBuyer;
  orgId: string;
  ownerToken: string;
  owner: Api;
  /** The purchaser prepares and the receiver counts; the owner where the business has neither. */
  purchaser: Api;
  receiver: Api;
  /** The owner's own address (an RFQ's delivery) and the sites, in the seed's order. */
  personalAddressId: string;
  siteIds: string[];
}

/** An address of that label among those at `path`, made if missing. */
async function address(
  api: ReturnType<typeof identity>,
  path: string,
  label: string,
  line1: string,
  pincode: string,
): Promise<string> {
  const listed = must(await api('GET', path), `addresses at ${path}`);
  const found = (listed.addresses as { id: string; label: string }[]).find(
    (a) => a.label === label,
  );
  if (found) return found.id;
  const made = await api('POST', path, {
    label,
    line1,
    city: CITY,
    stateCode: STATE,
    pincode,
    contactName: CONTACT.name,
    contactPhone: CONTACT.phone,
  });
  return must(made, `address ${label}`).id as string;
}

/** The business applies for a trade account and Ops verify it with a tier. */
async function verify(seed: SeedBuyer, orgId: string, owner: Api, staff: Api) {
  const network = `/v1/orgs/${orgId}/network`;
  const status = (await owner('GET', network)).data?.party?.status as string | undefined;
  if (status === 'verified') return;
  if (status === undefined || status === 'draft') {
    const saved = await owner('PUT', network, {
      legalName: seed.legalName,
      businessType: 'private_limited',
      pan: seed.pan,
      gstClassification: 'registered',
      gstin: seed.gstin,
      suppliesMaterials: false,
      profession: 'contractor',
      registeredAddress: { line1: seed.line1, city: CITY, state: STATE, pincode: seed.pincode },
    });
    must(saved, `${seed.key} trade account`);
    must(await owner('POST', `${network}/submit`), `${seed.key} trade account sent`);
  }
  const tier = 'seed_test';
  const tiered = await staff('POST', '/admin/pricing/trade-tiers', {
    tier,
    scope: 'default',
    discountBps: 0,
    effectiveFrom: new Date().toISOString(),
  });
  must(tiered, 'trade tier');
  // The PAN and GSTIN checks run on submission; Ops approve once they are back.
  await eventually(`${seed.key} verified`, async () => {
    const body = { decision: 'approve', note: 'Seeded test business.', tradeTier: tier };
    const decision = `/admin/network/parties/${orgId}/decision`;
    let decided = await staff('POST', decision, body);
    if (decided.code === 'PAN_NAME_MISMATCH') {
      decided = await staff('POST', decision, {
        ...body,
        panNameOverride: { reason: 'Seeded test business: a made-up PAN.' },
      });
    }
    if (decided.ok) return true;
    check(decided.code === 'NOT_ELIGIBLE', `${seed.key} approval: ${brief(decided.data)}`);
    return undefined;
  });
}

/** A member of the business in that role: invited, the invitation accepted, the business active. */
async function member(ownerToken: string, orgId: string, email: string, role: string) {
  const token = await session(email);
  const theirs = identity(token);
  const me = must(await theirs('GET', '/v1/me'), email);
  if (!(me.organisations as { id: string }[]).some((o) => o.id === orgId)) {
    const invited = await identity(ownerToken)('POST', `/v1/orgs/${orgId}/members/invite`, {
      kind: 'email',
      value: email,
      role,
    });
    check(
      invited.ok || invited.code === 'ALREADY_MEMBER',
      `inviting ${email}: ${brief(invited.data)}`,
    );
    const pending = must(await theirs('GET', '/v1/me/invitations'), 'invitations');
    const invitation = (pending.invitations as { id: string; orgId: string }[]).find(
      (i) => i.orgId === orgId,
    );
    check(invitation, `no invitation for ${email}`);
    must(await theirs('POST', `/v1/me/invitations/${invitation.id}/accept`), `${email} accepting`);
  }
  must(await theirs('POST', '/v1/me/active-org', { orgId }), `${email} switching`);
  return core(token);
}

// 6. A buying business: verified for trade buying, with its sites and its people.
async function buyer(seed: SeedBuyer, staff: Api): Promise<Buyer> {
  const [first, ...others] = seed.people;
  const ownerToken = await session(first!.email);
  const orgId = await organisation(ownerToken, 'trade_buyer', seed.displayName, seed.legalName);
  const owner = core(ownerToken);
  await verify(seed, orgId, owner, staff);
  const mine = identity(ownerToken);
  const personalAddressId = await address(
    mine,
    '/v1/me/addresses',
    `${seed.key} office (TEST)`,
    seed.line1,
    seed.pincode,
  );
  const contexts = `/v1/orgs/${orgId}/procurement-contexts`;
  const open = must(await owner('GET', contexts), `${seed.key} sites`).contexts as {
    id: string;
    name: string;
    status: string;
  }[];
  const siteIds: string[] = [];
  for (const site of seed.sites) {
    const found = open.find((c) => c.name === site.name && c.status === 'open');
    if (found) {
      siteIds.push(found.id);
      continue;
    }
    const siteAddressId = await address(
      mine,
      `/v1/orgs/${orgId}/addresses`,
      site.name,
      site.line1,
      site.pincode,
    );
    const made = await owner('POST', contexts, { name: site.name, siteAddressId });
    siteIds.push(must(made, `site ${site.name}`).id as string);
  }
  const people = new Map<string, Api>();
  for (const person of others) {
    people.set(person.role, await member(ownerToken, orgId, person.email, person.role));
  }
  step(`${seed.displayName}: ${siteIds.length} sites, ${seed.people.length} people`);
  return {
    seed,
    orgId,
    ownerToken,
    owner,
    purchaser: people.get('purchaser') ?? owner,
    receiver: people.get('receiver') ?? owner,
    personalAddressId,
    siteIds,
  };
}

interface World {
  staff: Api;
  payments: Payments;
  /** Payments as staff: the refunds list is theirs. */
  staffPayments: Payments;
  made: Catalogue;
  suppliers: Map<string, Supplier>;
  buyers: Map<string, Buyer>;
}

const productOf = (sku: string): SeedProduct => {
  const product = PRODUCTS.find((p) => p.sku === sku);
  check(product, `no product ${sku}`);
  return product;
};

/** The buyer's cart for the business, holding exactly these lines from that supplier. */
async function fillCart(
  w: World,
  api: Api,
  orgId: string,
  from: Supplier,
  lines: readonly { sku: string; quantity: number }[],
) {
  must(await api('PUT', '/v1/cart/buyer', { orgId }), 'buying for the business');
  const cart = (await api('GET', '/v1/cart')).data;
  for (const line of (cart?.lines ?? []) as { variantId?: string }[]) {
    if (line.variantId) await api('DELETE', `/v1/cart/lines/${line.variantId}`);
  }
  for (const line of lines) {
    const set = await api('PUT', `/v1/cart/lines/${w.made.variantIds.get(line.sku)}`, {
      quantity: line.quantity,
      offerId: from.offers.get(line.sku),
      city: CITY,
    });
    must(set, `cart line ${line.sku}`);
  }
}

/** The mock aggregator captures what the checkout asked for. */
async function pay(placed: {
  payment: Record<string, unknown>;
  checkout: { totals: { payPaise: string } };
}) {
  await kit.aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.payment['orderRef']),
    providerPaymentRef: `pay_seed_${randomUUID()}`,
    amountPaise: placed.checkout.totals.payPaise,
    method: 'upi',
  });
}

const statusOf = async (w: World, orderId: string): Promise<string | undefined> =>
  (await w.staff('GET', `/admin/seller-orders/${orderId}`)).data?.status as string | undefined;

const reaches = (w: World, orderId: string, ...statuses: string[]) =>
  eventually(
    `${orderId} ${statuses.join(' or ')}`,
    async () => {
      const status = await statusOf(w, orderId);
      return status && statuses.includes(status) ? status : undefined;
    },
    30_000,
  );

interface Line {
  sku: string;
  quantity: number;
  lineNo: number;
}

/** The order's lines as the service numbered them, with what was ordered. */
async function orderLines(
  from: Supplier,
  orderId: string,
  planned: PlannedOrder['lines'],
): Promise<Line[]> {
  const view = (await from.api('GET', `/v1/orgs/${from.orgId}/seller-orders/${orderId}`)).data;
  const lines = (view?.lines ?? []) as { lineNo?: number; sku?: string }[];
  return planned.map((line, i) => ({
    ...line,
    lineNo: lines.find((l) => l.sku === line.sku)?.lineNo ?? i + 1,
  }));
}

/** Places the order's checkout for its site and, unless it is to stay unpaid, pays it. */
async function place(w: World, order: PlannedOrder): Promise<MadeOrder> {
  const b = w.buyers.get(order.buyer)!;
  await fillCart(w, b.owner, b.orgId, w.suppliers.get(order.supplier)!, order.lines);
  const body = {
    procurementContextId: b.siteIds[order.site],
    contact: CONTACT,
    note: 'TEST DATA: a seeded order, not a real purchase.',
    clientLabel: 'TEST DATA',
    projectLabel: order.label,
  };
  const answer = await b.owner(
    'POST',
    '/v1/checkouts',
    body,
    keyOf('seed-procurement', order.label),
  );
  // A person starts 30 checkouts an hour; each owner places 24 of the plan's on a first run.
  check(answer.status !== 429, 'the hourly checkout limit is reached: rerun in an hour');
  const placed = must(answer, `checkout ${order.label}`);
  const checkoutId = placed.checkout.id as string;
  if (!['pending_payment', 'cancelled'].includes(order.scenario)) await pay(placed);
  const view = must(await b.owner('GET', `/v1/checkouts/${checkoutId}`), 'the checkout');
  const first = (view.orders as { id?: string; orderId?: string }[] | undefined)?.[0];
  const orderId = first?.orderId ?? first?.id;
  check(orderId, `checkout ${checkoutId} has no order: ${brief(view)}`);
  if (!['pending_payment', 'cancelled'].includes(order.scenario)) {
    await reaches(w, orderId, 'paid');
  }
  const made = { checkoutId, orderId, done: false, shifted: false };
  rememberOrder(order.label, made);
  return made;
}

/** The supplier's own invoice, billing a tenth more of the first line than was ordered. */
async function overbill(order: PlannedOrder, from: Supplier, orderId: string, lines: Line[]) {
  const fileId = await kit.uploadFile(
    kit.coreApi(from.token),
    'supplier_invoice' as never,
    'pdf',
    from.orgId,
  );
  const billed = lines.map((line, i) => {
    const product = productOf(line.sku);
    const quantity = line.quantity + (i === 0 ? Math.max(1, Math.floor(line.quantity / 10)) : 0);
    const taxable = BigInt(pricePaise(product, from.seed)) * BigInt(quantity);
    const gstRateBps = CATEGORIES[product.category].gstBps;
    const gst = (taxable * BigInt(gstRateBps) + 5_000n) / 10_000n;
    return { line, product, quantity, taxable, gstRateBps, gst };
  });
  const invoices = `/v1/orgs/${from.orgId}/seller-orders/${orderId}/invoices`;
  const body = {
    kind: 'invoice',
    number: `TEST/INV/${String(order.n).padStart(3, '0')}`,
    issuedOn: istDay(),
    supplierGstin: from.seed.gstin,
    lines: billed.map((x) => ({
      lineNo: x.line.lineNo,
      description: x.product.title,
      quantity: String(x.quantity),
      taxablePaise: String(x.taxable),
      gstRateBps: x.gstRateBps,
      gstPaise: String(x.gst),
    })),
    totalPaise: String(billed.reduce((sum, x) => sum + x.taxable + x.gst, 0n)),
    fileId,
  };
  const doc = must(
    await from.api('POST', invoices, body, keyOf('seed-invoice', order.label)),
    "the supplier's invoice",
  );
  const confirmed = await from.api('POST', `${invoices}/${doc.id}/confirm`, {
    version: doc.version,
  });
  must(confirmed, 'invoice confirmed');
}

/** The site counts what arrived: when `short`, a tenth of the first line is missing. */
async function receipt(
  b: Buyer,
  order: PlannedOrder,
  orderId: string,
  lines: Line[],
  short: boolean,
) {
  const body = {
    receivedAt: new Date().toISOString(),
    lines: lines.map((line, i) => {
      const missing = short && i === 0 ? Math.max(1, Math.floor(line.quantity / 10)) : 0;
      const counted = line.quantity - missing;
      return { lineNo: line.lineNo, counted, accepted: counted, damaged: 0, rejected: 0, held: 0 };
    }),
    photoIds: [],
  };
  const receipts = `/v1/orgs/${b.orgId}/receiving/${orderId}/receipts`;
  must(
    await b.receiver('POST', receipts, body, keyOf('seed-receipt', order.label)),
    'goods receipt',
  );
}

/** The aggregator's word that a cancelled order's refund reached the buyer, now rather than in days. */
async function refund(w: World, orderId: string) {
  if ((await reaches(w, orderId, 'refunding', 'refunded')) === 'refunded') return;
  const hold = await kit.holdOf(w.payments, orderId);
  const due = await eventually(`refund of ${orderId}`, async () => {
    const { data } = await w.staffPayments.GET('/v1/refunds', {
      params: { query: { status: 'instructed' } },
    });
    return data?.refunds.find((r) => r.holdId === hold.id);
  });
  await kit.aggregator({
    type: 'refund.processed',
    refundId: due.id,
    // Payments finds the refund by its id; the aggregator's own reference is not in its API.
    providerRefundRef: `seed:${due.id}`,
  });
  await reaches(w, orderId, 'refunded');
}

/** Payments' auto-release, now rather than in a week: the breakdown core-api scheduled. */
async function release(w: World, orderId: string) {
  if ((await statusOf(w, orderId)) === 'released') return;
  const scheduled = (await w.staff('GET', `/admin/seller-orders/${orderId}`)).data?.release;
  check(scheduled, `no release scheduled for ${orderId}`);
  const { netPaise: _net, ...breakdown } = scheduled as Record<string, unknown>;
  const hold = await kit.holdOf(w.payments, orderId);
  const released = await w.payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: hold.id } },
    body: breakdown as never,
  });
  check(released.data, `release: ${brief(released.error)}`);
  await reaches(w, orderId, 'released');
  await kit.settlePayout(w.payments, hold.id);
}

// 7. One order, played to where its scenario leaves it.
async function playOrder(w: World, order: PlannedOrder): Promise<void> {
  const b = w.buyers.get(order.buyer)!;
  const from = w.suppliers.get(order.supplier)!;
  const made = state.orders[order.label] ?? (await place(w, order));
  if (made.done) return;
  const { checkoutId, orderId } = made;
  const lines = await orderLines(from, orderId, order.lines);
  const first = lines[0]!;
  const seller = (action: string, body?: unknown, key?: string) =>
    from.api('POST', `/v1/orgs/${from.orgId}/seller-orders/${orderId}/${action}`, body, key);
  const buyerOrder = (action: string, body: unknown) =>
    b.owner('POST', `/v1/checkouts/${checkoutId}/orders/${orderId}/${action}`, body);
  const proof = () => kit.proofPhoto(kit.coreApi(from.token), from.orgId);
  const sitePhoto = () => kit.uploadFile(kit.coreApi(b.ownerToken), 'site_photo', 'png');
  const handover = async () => ({
    proofPhotoIds: [await proof()],
    receivedBy: 'Site supervisor (TEST)',
  });

  // Each step is taken only from the status before it, so a rerun carries on where it stopped.
  const accept = async () => {
    if ((await statusOf(w, orderId)) !== 'paid') return;
    must(await seller('accept', { promisedDate: istDay(from.seed.leadDays) }), 'acceptance');
  };
  const dispatch = async () => {
    await accept();
    if ((await statusOf(w, orderId)) !== 'confirmed') return;
    must(await seller('dispatch', { vehicleNumber: 'KA01TS1234' }), 'dispatch');
  };
  const deliver = async () => {
    await dispatch();
    if ((await statusOf(w, orderId)) !== 'dispatched') return;
    must(await seller('deliver', await handover()), 'delivery');
  };
  const receive = (short: boolean) => receipt(b, order, orderId, lines, short);
  const finish = (extra: Partial<MadeOrder> = {}) =>
    rememberOrder(order.label, { ...made, done: true, ...extra });

  switch (order.scenario) {
    case 'pending_payment':
    case 'paid':
      break;
    case 'cancelled':
      // An unpaid checkout is cancelled whole; an order's own cancel is for a paid one.
      must(await b.owner('POST', `/v1/checkouts/${checkoutId}/cancel`), 'cancelling');
      break;
    case 'declined':
      must(await seller('decline', { reason: 'Test data: out of stock this week.' }), 'declining');
      if (order.n % 2 === 0) await refund(w, orderId);
      break;
    case 'buyer_cancelled':
      await accept();
      must(await buyerOrder('cancel', { reason: 'Test data: site work put off.' }), 'cancelling');
      if (order.n % 2 === 0) await refund(w, orderId);
      break;
    case 'confirmed':
      await accept();
      break;
    case 'dispatched':
      await dispatch();
      break;
    case 'part_dispatched': {
      await accept();
      // About half of the first line goes first and is handed over; the rest is still to come.
      const part = {
        lines: [{ lineNo: first.lineNo, quantity: Math.max(1, Math.floor(first.quantity / 2)) }],
        vehicleNumber: 'KA01TS5678',
      };
      const sent = must(
        await seller('parts', part, keyOf('seed-part', order.label)),
        'part dispatch',
      );
      const receiving = `/v1/orgs/${from.orgId}/seller-orders/${orderId}/receiving`;
      const seen = (await from.api('GET', receiving)).data;
      const parts = (seen?.parts ?? sent?.parts ?? []) as { id?: string; dispatchId?: string }[];
      const dispatchId = parts.at(-1)?.dispatchId ?? parts.at(-1)?.id;
      check(dispatchId, `no part on ${orderId}: ${brief(seen)}`);
      must(await seller(`parts/${dispatchId}/delivered`, await handover()), 'part delivery');
      break;
    }
    case 'delivered':
      await deliver();
      break;
    case 'short_receipt':
      await deliver();
      await receive(true);
      break;
    case 'claimed': {
      await deliver();
      const claim = {
        description: 'Test data: bags torn and wet on arrival at the site.',
        photoIds: [await sitePhoto()],
        lines: [{ lineNo: first.lineNo, quantity: 1 }],
      };
      must(await buyerOrder('claim', claim), 'claim');
      break;
    }
    case 'returning': {
      await deliver();
      const back = {
        reason: 'not_as_described',
        description: 'Test data: the grade delivered is not the grade ordered.',
        photoIds: [await sitePhoto()],
        lines: [{ lineNo: first.lineNo, quantity: 1 }],
        outcome: 'refund',
      };
      must(await buyerOrder('return', back), 'return');
      break;
    }
    case 'invoice_hold':
      // The over-billing must hold the payout before the site's receipt, which otherwise lets
      // the money go; it holds once the supplier's half hour to correct the invoice has passed.
      await deliver();
      if ((await statusOf(w, orderId)) !== 'delivered') break;
      await overbill(order, from, orderId, lines);
      await ageFindings(orderId);
      must(await w.staff('POST', `/admin/seller-orders/${orderId}/matching/check`), 'match check');
      await receive(false);
      break;
    case 'released':
      await deliver();
      await receive(false);
      await release(w, orderId);
      break;
  }
  finish();
}

const NAME_OK = /^[a-z_][a-z0-9_]*$/;

/** One update a table of `core_api` that names an order or a checkout: its times, back by days. */
async function moves(client: pg.Client): Promise<{ sql: string; by: 'order' | 'checkout' }[]> {
  const columns = await client.query<{ table_name: string; column_name: string; kind: string }>(
    `select c.table_name, c.column_name,
            case when c.data_type in ('timestamp with time zone', 'date')
                 then 'time' else 'key' end as kind
       from information_schema.columns c
       join information_schema.tables t
         on t.table_schema = c.table_schema and t.table_name = c.table_name
        and t.table_type = 'BASE TABLE'
      where c.table_schema = 'core_api'
        and c.is_generated = 'NEVER'
        and (c.data_type in ('timestamp with time zone', 'date')
             or c.column_name in ('order_id', 'checkout_id'))`,
  );
  const tables = new Map<string, { times: string[]; keys: string[] }>();
  for (const { table_name: table, column_name: column, kind } of columns.rows) {
    if (!NAME_OK.test(table) || !NAME_OK.test(column)) continue;
    const seen = tables.get(table) ?? { times: [], keys: [] };
    tables.set(
      table,
      kind === 'time'
        ? { ...seen, times: [...seen.times, column] }
        : { ...seen, keys: [...seen.keys, column] },
    );
  }
  // One key a table, so no row moves twice: the order's and the checkout's own rows by their
  // ids, any other table by the order it names, else by the checkout.
  const OWN: Record<string, 'order' | 'checkout'> = {
    materials_orders: 'order',
    commerce_checkouts: 'checkout',
  };
  return [...tables].flatMap(([table, { times, keys }]) => {
    const by =
      OWN[table] ??
      (keys.includes('order_id') ? 'order' : keys.includes('checkout_id') ? 'checkout' : undefined);
    if (!by || times.length === 0) return [];
    const key = OWN[table] ? 'id' : `${by}_id`;
    const moved = times.map((c) => `${c} = ${c} - make_interval(days => $2::int)`).join(', ');
    return [{ by, sql: `update core_api.${table} set ${moved} where ${key} = $1` }];
  });
}

/** An invoice match's findings carry their first sight inside the JSON: it moves with the order. */
const FIRST_SEEN = `update core_api.commerce_invoice_matches set findings = coalesce((
  select jsonb_agg(case when f ? 'firstSeen' then jsonb_set(f, '{firstSeen}', to_jsonb(to_char(
    ((f->>'firstSeen')::timestamptz - make_interval(days => $2::int)) at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) else f end)
  from jsonb_array_elements(findings) f), '[]'::jsonb) where order_id = $1`;

/** The findings of one order's invoice match, first seen a day ago: past the grace. */
async function ageFindings(orderId: string) {
  const client = new pg.Client({ connectionString: localAdminUrl(NAME) });
  await client.connect();
  try {
    await client.query(FIRST_SEEN, [orderId, 1]);
  } finally {
    await client.end();
  }
}

// 8. Back in time: every `core_api` row of the order and its checkout, by whole days. Payments'
// rows keep today's dates, so the move pays nothing out early.
async function moveBack(orders: { label: string; made: MadeOrder; days: number }[]) {
  if (orders.length === 0) return;
  const client = new pg.Client({ connectionString: localAdminUrl(NAME) });
  await client.connect();
  try {
    const updates = [...(await moves(client)), { by: 'order', sql: FIRST_SEEN }];
    for (const { label, made, days } of orders) {
      try {
        await client.query('begin');
        await client.query('set local session_replication_role = replica');
        for (const { sql, by } of updates) {
          await client.query(sql, [by === 'order' ? made.orderId : made.checkoutId, days]);
        }
        // Remembered before the commit, so a run killed between the two never moves it twice.
        rememberOrder(label, { ...made, shifted: true });
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        rememberOrder(label, made);
        throw new Error(`moving ${label} back ${days} days: ${String(error)}`, { cause: error });
      }
    }
  } finally {
    await client.end();
  }
  const oldest = Math.max(...orders.map((o) => o.days));
  step(`${orders.length} orders moved back in time, the oldest ${oldest} days`);
}

/** The RFQ of that name: a BOQ for the site with its rows matched, and the RFQ asked from it. */
async function rfqOf(w: World, b: Buyer, rfq: SeedRfq): Promise<string> {
  const known = state.rfqs[rfq.name];
  if (known) return known;
  const sheet = {
    name: rfq.name,
    orgId: b.orgId,
    contextId: b.siteIds[rfq.site],
    rows: rfq.lines.map((line) => ({
      item: productOf(line.sku).title,
      quantity: String(line.quantity),
      unit: productOf(line.sku).unit.toLowerCase(),
      room: 'Structure',
    })),
  };
  const boq = must(
    await b.owner('POST', '/v1/boqs', sheet, keyOf('seed-boq', rfq.name)),
    'the BOQ',
  );
  for (const [i, line] of rfq.lines.entries()) {
    const fixed = await b.owner('PUT', `/v1/boqs/${boq.id}/rows/${i + 1}`, {
      variantId: w.made.variantIds.get(line.sku),
      quantity: line.quantity,
    });
    must(fixed, `BOQ row ${i + 1}`);
  }
  const ask = {
    addressId: b.personalAddressId,
    wantedBy: istDay(14),
    note: 'TEST DATA: a seeded request for quotations.',
  };
  const asked = must(
    await b.owner('POST', `/v1/boqs/${boq.id}/rfq`, ask, keyOf('seed-rfq', rfq.name)),
    `RFQ ${rfq.name}`,
  );
  const id = asked.rfq.id as string;
  remember({ rfqs: { ...state.rfqs, [rfq.name]: id } });
  return id;
}

// 9. RFQs from a business's BOQ with two suppliers' bids; some ordered, some left for approval.
async function playRfq(w: World, rfq: SeedRfq) {
  const b = w.buyers.get(rfq.buyer)!;
  const id = await rfqOf(w, b, rfq);
  const asked = must(await b.owner('GET', `/v1/rfqs/${id}`), 'the RFQ');
  if (asked.status !== 'open') return;
  for (const key of rfq.bidders) {
    const from = w.suppliers.get(key)!;
    const has = (asked.bids as { sellerOrgId: string }[]).some((x) => x.sellerOrgId === from.orgId);
    if (has) continue;
    const bid = {
      validUntil: new Date(Date.now() + 7 * DAY).toISOString(),
      note: 'TEST DATA: from stock, delivered to site.',
      lines: (asked.lines as { lineNo: number; variantId: string }[]).map((line) => {
        const sku = w.made.skuOf.get(line.variantId)!;
        return {
          lineNo: line.lineNo,
          offerId: from.offers.get(sku),
          unitPricePaise: pricePaise(productOf(sku), from.seed),
          deliveryBy: asked.wantedBy as string,
        };
      }),
    };
    must(await from.api('PUT', `/v1/orgs/${from.orgId}/rfqs/${id}/bid`, bid), `bid from ${key}`);
  }
  if (rfq.end === 'open') return;
  const bidded = must(await b.owner('GET', `/v1/rfqs/${id}`), 'the RFQ with its bids');
  // The first bidder's is the cheaper bid: every line is ordered from it.
  const winner = w.suppliers.get(rfq.bidders[0])!.orgId;
  const chosen = (bidded.bids as { id: string; sellerOrgId: string }[]).find(
    (x) => x.sellerOrgId === winner,
  );
  check(chosen, `no bid from ${rfq.bidders[0]} on ${rfq.name}`);
  const choices = (bidded.lines as { lineNo: number }[]).map((line) => ({
    lineNo: line.lineNo,
    bidId: chosen.id,
  }));
  if (rfq.end === 'ordered') {
    const placed = await b.owner(
      'POST',
      `/v1/rfqs/${id}/checkout`,
      { choices, contact: CONTACT },
      keyOf('seed-rfq-order', rfq.name),
    );
    await pay(must(placed, `ordering ${rfq.name}`));
    return;
  }
  // Left waiting for the business's approval; asked already on a rerun (409).
  const waiting = await b.purchaser('POST', `/v1/rfqs/${id}/approval`, { choices });
  check(waiting.ok || waiting.status === 409, `approval of ${rfq.name}: ${brief(waiting.data)}`);
}

/** The business's purchase policy: every purchase needs another member's approval, or none does. */
async function approvalPolicy(b: Buyer, enabled: boolean) {
  const path = `/v1/orgs/${b.orgId}/purchase-policy`;
  const current = must(await b.owner('GET', path), 'purchase policy');
  if (Boolean(current.enabled) === enabled) return;
  const policy = {
    enabled,
    approvalFromPaise: '0',
    selfApproval: false,
    priceToleranceBps: 0,
    approvers: [],
    version: current.version as number,
  };
  must(await b.owner('PUT', path, policy), `purchase policy ${enabled ? 'on' : 'off'}`);
}

// 10. Carts the purchaser saves and hands on for approval; left waiting.
async function pendingApprovals(w: World, b: Buyer) {
  for (const wanted of PENDING_APPROVALS) {
    if (state.approvals[wanted.name]) continue;
    await fillCart(w, b.purchaser, b.orgId, w.suppliers.get(wanted.supplier)!, [wanted]);
    const saved = must(
      await b.purchaser(
        'POST',
        `/v1/orgs/${b.orgId}/saved-purchases`,
        { name: wanted.name, contextId: b.siteIds[wanted.site] },
        keyOf('seed-saved', wanted.name),
      ),
      `saved purchase ${wanted.name}`,
    );
    const purchase = `/v1/orgs/${b.orgId}/saved-purchases/${saved.id}`;
    const revision = (saved.revision as number | undefined) ?? 1;
    must(await b.purchaser('POST', `${purchase}/handoff`, { revision }), 'handing it on');
    must(await b.purchaser('POST', `${purchase}/approval`, { revision }), 'asking approval');
    remember({ approvals: { ...state.approvals, [wanted.name]: true } });
  }
}

/** What the stack holds now, read as the business's owner through the order search. */
async function summary(b: Buyer) {
  const counts = new Map<string, number>();
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const page: Answer = await b.owner(
      'GET',
      `/v1/orgs/${b.orgId}/orders/search?limit=100${query}`,
    );
    if (!page.ok) break;
    for (const row of page.data.orders as { status: string }[]) {
      counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    }
    cursor = page.data.next as string | null;
  } while (cursor);
  const read = [...counts].map(([status, n]) => `${status} ${n}`).join(', ');
  step(`${b.seed.displayName}: ${read || 'no orders read'}`);
}

// --- The run. ---
const staffToken = (await kit.staffSession()).token;
const staff = core(staffToken);

// A reset database forgets the orders: so does the seed.
const known = Object.values(state.orders)[0];
if (known && !(await staff('GET', `/admin/checkouts/${known.checkoutId}`)).ok) {
  remember({ ...EMPTY });
  step('the database was reset since the last run: starting again');
}

const payments = kit.paymentsApi(await kit.serviceToken());
const made = await catalogue(staff, staffToken);
const suppliers = new Map<string, Supplier>();
for (const seed of SUPPLIERS) {
  suppliers.set(seed.key, await supplier(seed, staffToken, made, payments));
}
const buyers = new Map<string, Buyer>();
for (const seed of BUYERS) buyers.set(seed.key, await buyer(seed, staff));
const staffPayments = kit.paymentsApi(staffToken);
const world: World = { staff, payments, staffPayments, made, suppliers, buyers };
const approving = buyers.get(APPROVAL_BUYER)!;

// The owners place the orders themselves, so approvals stay off until the orders are in.
await approvalPolicy(approving, false);
const plan = planOrders();
const failures: string[] = [];
const failed = (what: string, error: unknown) =>
  failures.push(`${what}: ${String(error).slice(0, 300)}`);
for (const order of plan) {
  try {
    await playOrder(world, order);
  } catch (error) {
    failed(`${order.label} (${order.scenario})`, error);
  }
  // Gentle on the stack's rate limits.
  await sleep(150);
}
step(`${plan.length - failures.length} of ${plan.length} orders played`);

try {
  await moveBack(
    plan.flatMap((order) => {
      const done = state.orders[order.label];
      return done?.done && !done.shifted && order.ageDays > 0
        ? [{ label: order.label, made: done, days: order.ageDays }]
        : [];
    }),
  );
} catch (error) {
  failed('moving orders back in time', error);
}

for (const rfq of RFQS.filter((r) => r.end !== 'approval')) {
  try {
    await playRfq(world, rfq);
  } catch (error) {
    failed(`RFQ ${rfq.name}`, error);
  }
}
try {
  await approvalPolicy(approving, true);
  for (const rfq of RFQS.filter((r) => r.end === 'approval')) await playRfq(world, rfq);
  await pendingApprovals(world, approving);
} catch (error) {
  failed('pending approvals', error);
}

for (const b of buyers.values()) await summary(b);

if (failures.length > 0) {
  process.stderr.write(
    `${NAME}: ${failures.length} did not reach their state; a rerun tries them again:\n  ${failures.join('\n  ')}\n`,
  );
  process.exit(1);
}
step('test data ready: every name carries "(TEST)", every email is at example.com');
