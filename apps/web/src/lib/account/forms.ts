// The customer area's forms, checked before anything is sent (public-site.md W5): a new project
// request (projects.md §4), a new site address (Identity), and the error code each failure shows.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountForms } from '../../i18n/messages/lib-account-forms';
import { formPhotoIds } from './ids';

/**
 * An address's state as Identity keeps it (two letters). Which states are in use is
 * `tax.gst.states` (adaptability.md §4.1), which Identity checks when it saves the address.
 */
const STATE_CODE = /^[A-Z]{2}$/;

const COMMON_STATE_CODES = ['KA', 'TN', 'TG', 'MH', 'DL', 'KL', 'AP'] as const;

/** The states offered first in an address form, as code and name; Identity accepts any in use. */
export const commonStates = (
  locale: Locale,
): readonly (readonly [(typeof COMMON_STATE_CODES)[number], string])[] =>
  COMMON_STATE_CODES.map(
    (code) => [code, translator(locale, libAccountForms)(`state.${code}`)] as const,
  );

export const ProjectRequest = z.object({
  serviceCode: z.string().min(1).max(60),
  addressId: z.string().optional(),
  scope: z.string().trim().min(10).max(4000),
  budgetBand: z.enum(['under_1l', '1l_3l', '3l_7l', '7l_15l', 'over_15l']),
  timeline: z.enum(['now', 'within_1m', 'within_3m', 'later']),
  propertyType: z.enum(['apartment', 'independent_house', 'villa', 'commercial']),
  attempt: z.uuid(),
});
export type ProjectRequest = z.infer<typeof ProjectRequest>;

export const NewAddress = z.object({
  line1: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(80),
  stateCode: z.string().regex(STATE_CODE),
  pincode: z.string().regex(/^[1-9]\d{5}$/),
  // The contract names the person at the site (projects.md, contract generation).
  contactName: z.string().trim().min(2).max(80),
});
export type NewAddress = z.infer<typeof NewAddress>;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const fields = (form: FormData) => Object.fromEntries(form) as Record<string, string>;

/** A new request, or the code of what is wrong with it (`scope` gets its own words). */
export function parseProjectRequest(form: FormData): Parsed<ProjectRequest> {
  const parsed = ProjectRequest.safeParse(fields(form));
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    error: parsed.error.issues.some((i) => i.path[0] === 'scope') ? 'scope' : 'form',
  };
}

/** A request takes up to 20 site photos (core-api checks them again, and that they are hers). */
export const MAX_REQUEST_PHOTOS = 20;

/** The site photos the request's picker uploaded, or `project_photos` when there are too many. */
export function projectPhotoIds(form: FormData): Parsed<string[]> {
  const photoIds = formPhotoIds(form);
  return photoIds.length > MAX_REQUEST_PHOTOS
    ? { ok: false, error: 'project_photos' }
    : { ok: true, value: photoIds };
}

/** A saved address's id from the form, or null when the customer chose to add a new one. */
export function chosenAddressId(form: FormData): string | null {
  const value = String(form.get('addressId') ?? '');
  return /^adr_[0-9A-HJKMNP-TV-Z]{26}$/.test(value) ? value : null;
}

/** A new site address from the form, or `address` when something is missing. */
export function parseNewAddress(form: FormData): Parsed<NewAddress> {
  const parsed = NewAddress.safeParse(fields(form));
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: 'address' };
}

/** A mobile number as Identity keeps it: 10 digits from 6, after spaces and a +91 or 0. */
const Mobile = z
  .string()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|0)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/));

/** An address the shop delivers to (marketplace-orders.md §4): who takes the goods and the floor. */
export const ShopAddress = NewAddress.extend({
  label: z.string().trim().min(1).max(40),
  contactPhone: z.union([z.literal(''), Mobile]),
  floorNote: z.string().trim().max(100),
});
export type ShopAddress = z.infer<typeof ShopAddress>;

/** A delivery address from the form, its empty optional fields left out, or `address_fields`. */
export function parseShopAddress(form: FormData): Parsed<
  Omit<ShopAddress, 'contactPhone' | 'floorNote'> & {
    contactPhone?: string;
    floorNote?: string;
  }
> {
  const parsed = ShopAddress.safeParse({
    // i18n-ignore: the default label saved with the address, data the customer can rename
    label: 'Home',
    contactPhone: '',
    floorNote: '',
    ...fields(form),
  });
  if (!parsed.success) return { ok: false, error: 'address_fields' };
  const { contactPhone, floorNote, ...rest } = parsed.data;
  return {
    ok: true,
    value: {
      ...rest,
      ...(contactPhone ? { contactPhone } : {}),
      ...(floorNote ? { floorNote } : {}),
    },
  };
}
