// A business's saved purchases on the web (docs/design/purchasing.md §7, P5 to P9; TD-04): who
// may place them, the links that carry the business, what a member may do with one as it stands,
// its state's tone, and the forms read into core-api's bodies (checked again there). Pure:
// unit-tested.
import { CONTEXT_ID, ORG_ID, type BuyingOrg } from './boq-owners';
import type { Tone } from './format';

export const PURCHASE_ID = /^spu_[0-9A-HJKMNP-TV-Z]{26}$/;
const CHECKOUT_ID = /^chk_[0-9A-HJKMNP-TV-Z]{26}$/;
const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
const PINCODE = /^[1-9]\d{5}$/;
export const MAX_PURCHASE_NAME = 80;
export const MAX_PURCHASE_NOTE = 300;

export const PURCHASE_STATUSES = ['saved', 'handed', 'returned', 'taken', 'withdrawn'] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

/** P5: roles that place a business's purchases (`org:purchases:place`); Identity's roles say so. */
const PLACING_ROLES = new Set(['owner']);
export const mayPlace = (org: Pick<BuyingOrg, 'role'>) => PLACING_ROLES.has(org.role);

/** The business's saved purchases, and one of them. */
export const purchasesHref = (orgId: string) =>
  `/account/purchases?${new URLSearchParams({ for: orgId }).toString()}`;
export const purchaseHref = (orgId: string, purchaseId: string) =>
  `/account/purchases/${purchaseId}?${new URLSearchParams({ for: orgId }).toString()}`;

/** A state's tone: waiting on a placer, sent back, done, or nothing to do. */
export const PURCHASE_TONE: Readonly<Record<PurchaseStatus, Tone>> = {
  saved: 'neutral',
  handed: 'waiting',
  returned: 'problem',
  taken: 'done',
  withdrawn: 'neutral',
};

export interface PurchaseFacts {
  status: PurchaseStatus;
  preparedBy: string;
}

/** Who looks at a purchase: themselves, and what their role in the business lets them do. */
export interface PurchaseViewer {
  userId: string;
  canPrepare: boolean;
  canPlace: boolean;
}

export interface PurchaseActions {
  /** Save their cart again as its next revision. */
  revise: boolean;
  handOn: boolean;
  take: boolean;
  giveBack: boolean;
  withdraw: boolean;
}

/**
 * P7: what the viewer may do with a purchase as it stands: its preparer saves it again and hands
 * it on; one who places takes it or returns it once it is handed on; either ends it while it is
 * open. core-api decides; this only chooses the buttons.
 */
export function purchaseActions(purchase: PurchaseFacts, viewer: PurchaseViewer): PurchaseActions {
  const { status } = purchase;
  const open = status === 'saved' || status === 'handed' || status === 'returned';
  const mine = viewer.canPrepare && purchase.preparedBy === viewer.userId;
  const handed = status === 'handed';
  return {
    revise: mine && open,
    handOn: mine && status === 'saved',
    take: viewer.canPlace && handed,
    giveBack: viewer.canPlace && handed,
    withdraw: open && (mine || viewer.canPlace),
  };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export type SaveError = 'form' | 'purchase_name' | 'purchase_note' | 'purchase_place';

export interface SaveBody {
  name: string;
  contextId?: string;
  note?: string;
  city?: string;
  pincode?: string;
  fromCheckoutId?: string;
}

/**
 * P7, P8: the form that saves a cart, or buys an earlier order again, for the business: its name,
 * the site when one is chosen, the city (and PIN code) when no site says where, a note, and the
 * order to buy again.
 */
export function parseSave(
  form: FormData,
): { ok: true; value: { orgId: string; body: SaveBody } } | { ok: false; error: SaveError } {
  const orgId = text(form, 'orgId');
  const contextId = text(form, 'contextId');
  const fromCheckoutId = text(form, 'fromCheckoutId');
  if (!ORG_ID.test(orgId) || (contextId && !CONTEXT_ID.test(contextId))) {
    return { ok: false, error: 'form' };
  }
  if (fromCheckoutId && !CHECKOUT_ID.test(fromCheckoutId)) return { ok: false, error: 'form' };
  const name = text(form, 'name');
  if (!name || name.length > MAX_PURCHASE_NAME) return { ok: false, error: 'purchase_name' };
  const note = text(form, 'note');
  if (note.length > MAX_PURCHASE_NOTE) return { ok: false, error: 'purchase_note' };
  const city = text(form, 'city');
  const pincode = text(form, 'pincode');
  if ((city && (city.length < 2 || city.length > 100)) || (pincode && !PINCODE.test(pincode))) {
    return { ok: false, error: 'purchase_place' };
  }
  // Without a site, the city says where it is priced; core-api asks for one of the two.
  if (!contextId && !city) return { ok: false, error: 'purchase_place' };
  return {
    ok: true,
    value: {
      orgId,
      body: {
        name,
        ...(contextId ? { contextId } : {}),
        ...(note ? { note } : {}),
        ...(city ? { city } : {}),
        ...(city && pincode ? { pincode } : {}),
        ...(fromCheckoutId ? { fromCheckoutId } : {}),
      },
    },
  };
}

export interface PurchaseStep {
  orgId: string;
  purchaseId: string;
  /** The revision the page showed: core-api refuses a step on an older one. */
  revision: number;
}

/** The business, the purchase and the revision a step's form names (hidden fields). */
export function parseStep(form: FormData): { ok: true; value: PurchaseStep } | { ok: false } {
  const orgId = text(form, 'orgId');
  const purchaseId = text(form, 'purchaseId');
  const revision = Number(text(form, 'revision'));
  if (!ORG_ID.test(orgId) || !PURCHASE_ID.test(purchaseId)) return { ok: false };
  if (!Number.isInteger(revision) || revision < 1) return { ok: false };
  return { ok: true, value: { orgId, purchaseId, revision } };
}

/** A note with a revision (optional) or with a return (required): at most 300 characters. */
export function parseNote(
  form: FormData,
  required: boolean,
): { ok: true; value: string | undefined } | { ok: false } {
  const note = text(form, 'note');
  if (note.length > MAX_PURCHASE_NOTE || (required && !note)) return { ok: false };
  return { ok: true, value: note || undefined };
}

/** P6: the site and the business's address a form gives it; an empty choice takes it away. */
export function parseSiteAddress(form: FormData):
  | { ok: true; value: { orgId: string; contextId: string; siteAddressId: string | null } }
  | {
      ok: false;
    } {
  const orgId = text(form, 'orgId');
  const contextId = text(form, 'contextId');
  const addressId = text(form, 'siteAddressId');
  if (!ORG_ID.test(orgId) || !CONTEXT_ID.test(contextId)) return { ok: false };
  if (addressId && !ADDRESS_ID.test(addressId)) return { ok: false };
  return { ok: true, value: { orgId, contextId, siteAddressId: addressId || null } };
}

/** What a take left out, for the page it lands on: lines and rows not taken, as counts. */
export function takenParams(taken: {
  skipped: readonly unknown[];
  rows: readonly unknown[];
}): Record<string, string> {
  return {
    ...(taken.skipped.length > 0 ? { skipped: String(taken.skipped.length) } : {}),
    ...(taken.rows.length > 0 ? { rows: String(taken.rows.length) } : {}),
  };
}

/** A count carried in a link: a small whole number, else nothing. */
export function countParam(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 1000 ? n : 0;
}
