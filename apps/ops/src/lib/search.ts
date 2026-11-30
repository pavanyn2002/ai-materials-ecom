// Ops search (ops-operations.md §4.4): what a query is, where an id goes, and the rows each
// section shows. Search fans out over each module's own list routes; there is no search service
// yet (R1-06). Pure: unit-tested. In one product (editions.md §4.4) the other product's sections
// and id shortcuts are left out.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { EditionPart } from '@platform/kernel';
import { PRODUCT_STATUS, skuList, type ProductSummary } from './catalogue';
import { rupees } from './money';
import { KIND_LABEL, PARTY_STATUS, type OpsParty } from './network';
import { moment } from './orders';

export type IdPrefix = 'usr' | 'org' | 'prj' | 'qjb' | 'mto' | 'prd';

export type Query =
  | { kind: 'short' }
  | { kind: 'id'; prefix: IdPrefix; id: string }
  | { kind: 'phone'; phone: string }
  | { kind: 'email'; email: string }
  | { kind: 'text'; text: string };

const ID = /^(usr|org|prj|qjb|mto|prd)_([0-9a-hjkmnp-tv-z]{26})$/i;
/** An Indian mobile: 10 digits from 6, after an optional +91, 91 or 0. */
const MOBILE = /^(?:\+?91|0)?([6-9]\d{9})$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** What the list routes take as `q`. */
const MAX_TEXT = 100;

/** Decides how to search for what staff typed in the shell's search box. */
export function classify(raw: string): Query {
  const q = raw.trim();
  if (q.length < 2) return { kind: 'short' };
  const id = ID.exec(q);
  if (id) {
    const prefix = id[1]!.toLowerCase() as IdPrefix;
    return { kind: 'id', prefix, id: `${prefix}_${id[2]!.toUpperCase()}` };
  }
  const mobile = MOBILE.exec(q.replace(/[\s()-]/g, ''));
  if (mobile) return { kind: 'phone', phone: `+91${mobile[1]}` };
  if (EMAIL.test(q)) return { kind: 'email', email: q.toLowerCase() };
  return { kind: 'text', text: q.slice(0, MAX_TEXT) };
}

/** The parts of the edition, as `modulesFor` takes them; every part on when not given. */
type Parts = Readonly<Partial<Record<EditionPart, boolean>>>;
const on = (parts: Parts | undefined, part: EditionPart) => parts?.[part] ?? true;

/** Ids that have their own Ops page in this edition, which search opens straight away. */
export function idPage(prefix: IdPrefix, id: string, parts?: Parts): string | null {
  if (prefix === 'prj') return on(parts, 'projects') ? `/projects/${id}` : null;
  // A marketplace order is an `mto_` too; its materials page sends it on to the marketplace, and
  // without the project materials queue (Materials alone) it opens the marketplace's page itself.
  if (prefix === 'mto') {
    if (on(parts, 'link.projectMaterials')) return `/queues/materials-orders/${id}`;
    return on(parts, 'commerce') ? `/marketplace/orders/${id}` : null;
  }
  if (prefix === 'prd') return on(parts, 'catalogue.products') ? `/catalogue/products/${id}` : null;
  return null;
}

/** The sections a search can show, and the permission each needs. */
export const SECTIONS = {
  people: { label: 'People', permission: 'users:read' },
  orgs: { label: 'Organisations', permission: 'orgs:read' },
  parties: { label: 'Vendors and sellers', permission: 'network:read' },
  projects: { label: 'Projects', permission: 'projects:read' },
  quickJobs: { label: 'Quick jobs', permission: 'projects:read' },
  orders: { label: 'Materials orders', permission: 'commerce:read' },
  // Products by title, brand or slug, or an exact SKU (marketplace-operations.md §4).
  products: { label: 'Products', permission: 'catalogue:read' },
} as const;
export type Section = keyof typeof SECTIONS;

/** The part of the edition a section's records belong to; the rest are shared. */
const SECTION_PART: Partial<Record<Section, EditionPart>> = {
  projects: 'projects',
  quickJobs: 'projects',
  orders: 'link.projectMaterials',
  products: 'catalogue.products',
};

/** The sections a query searches in this edition, before permissions. */
export function sectionsFor(query: Query, parts?: Parts): Section[] {
  return allSectionsFor(query).filter((s) => {
    const part = SECTION_PART[s];
    return part === undefined || on(parts, part);
  });
}

function allSectionsFor(query: Query): Section[] {
  switch (query.kind) {
    case 'short':
      return [];
    case 'text':
      return ['orgs', 'parties', 'products'];
    case 'phone':
    case 'email':
      return ['people', 'projects', 'quickJobs', 'orders'];
    case 'id':
      if (query.prefix === 'usr') return ['people', 'projects', 'quickJobs', 'orders'];
      // A party opens its own page before this; what is left is the organisation.
      if (query.prefix === 'org') return ['orgs'];
      if (query.prefix === 'qjb') return ['quickJobs'];
      return [];
  }
}

/** Splits sections into those this staff member may see and the labels of those hidden. */
export function permitted(sections: readonly Section[], permissions: readonly string[]) {
  const shown = sections.filter((s) => permissions.includes(SECTIONS[s].permission));
  const hidden = sections
    .filter((s) => !shown.includes(s))
    .map((s) => `${SECTIONS[s].label} (needs ${SECTIONS[s].permission})`);
  return { shown, hidden };
}

/** "pending_payment" → "Pending payment". */
export const statusWords = (status: string) => {
  const words = status.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;
export type OpsProject = Json<'/admin/projects'>['projects'][number];
export type OpsQuickJob = Json<'/admin/quick-jobs/{id}'>;
export type OpsOrderSummary = Json<'/admin/materials-orders'>['orders'][number];

export interface ResultRow {
  id: string;
  /** The Ops page for this row, when there is one. */
  href: string | null;
  title: string;
  detail: string;
  status: string;
  when: string;
}

const TITLE_CHARS = 80;
const short = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_CHARS ? `${flat.slice(0, TITLE_CHARS - 1).trimEnd()}…` : flat;
};

export const userResult = (u: {
  id: string;
  displayName: string | null;
  status: string;
  createdAt: string;
}): ResultRow => ({
  id: u.id,
  // The person's account page (FS-03); their projects, jobs and orders list below as well. The
  // People section shows only to staff with users:read, which the page needs too.
  href: `/people/${u.id}`,
  title: u.displayName ?? 'No name yet',
  detail: 'Person',
  status: statusWords(u.status),
  when: moment(u.createdAt),
});

/** An Identity organisation; vendors and sellers link to their Network page for staff who read it. */
export const orgResult = (
  o: { id: string; kind: string; displayName: string; status: string; createdAt: string },
  canReadNetwork: boolean,
): ResultRow => ({
  id: o.id,
  href:
    canReadNetwork && (o.kind === 'vendor' || o.kind === 'seller')
      ? `/queues/network/${o.id}`
      : null,
  title: o.displayName,
  detail: statusWords(o.kind),
  status: statusWords(o.status),
  when: moment(o.createdAt),
});

export const partyResult = (p: OpsParty): ResultRow => ({
  id: p.orgId,
  href: `/queues/network/${p.orgId}`,
  title: p.legalName,
  detail: `${KIND_LABEL[p.kind]} · ${p.gstin ?? 'Unregistered'}`,
  status: PARTY_STATUS[p.status].label,
  when: moment(p.updatedAt),
});

export const projectResult = (p: OpsProject): ResultRow => ({
  id: p.id,
  href: `/projects/${p.id}`,
  title: short(p.request.scope),
  detail: `${p.serviceCode} · ${p.city} ${p.pincode}`,
  status: statusWords(p.status),
  when: moment(p.createdAt),
});

export const quickJobResult = (j: OpsQuickJob): ResultRow => ({
  id: j.id,
  // shortcut: the dispatch queue has no page per job yet, so the row links to the queue.
  href: '/queues/quick-jobs',
  title: `${j.packageName} · ${j.quantity} ${j.unit}`,
  detail: `${j.vendor?.name ?? 'No vendor yet'} · ${j.city} ${j.pincode} · ${rupees(j.money.totalPaise)}`,
  status: statusWords(j.status),
  when: j.startsAt ? moment(j.startsAt) : 'Time not chosen',
});

export const orderResult = (o: OpsOrderSummary): ResultRow => ({
  id: o.id,
  href: `/queues/materials-orders/${o.id}`,
  title: o.seller.name,
  detail: `${o.lines.length} ${o.lines.length === 1 ? 'line' : 'lines'} · ${o.city} ${o.pincode} · ${rupees(o.money.amountPaise)}`,
  status: statusWords(o.status),
  when: moment(o.createdAt),
});

export const productResult = (p: ProductSummary): ResultRow => ({
  id: p.id,
  href: `/catalogue/products/${p.id}`,
  title: p.title,
  detail: `${p.brand || 'No brand'} · ${skuList(p.skus)}`,
  status: PRODUCT_STATUS[p.status].label,
  when: moment(p.updatedAt),
});
