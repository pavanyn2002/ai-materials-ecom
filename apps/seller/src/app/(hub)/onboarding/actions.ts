'use server';
// Onboarding (seller-hub.md Q1, network.md §4): the business details, sending them for review,
// and the payout account once verified. Each step is core-api's; Seller Hub sends the form as the
// owner (Q4). Sellers are GST-registered (D13) and have no background check (network.md Q2).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { disclosureOf } from '../../../lib/disclosure';
import { fillQuery } from '../../../lib/gst-fill';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/onboarding';

const back = (
  params: { notice?: NoticeCode; error?: string; draft?: string },
  anchor = '',
): never => redirect(withQuery(PAGE, params) + anchor);

/** The WhatsApp draft the form was filled from (whatsapp-onboarding.md §6.3), if any. */
const draftOf = (form: FormData) => {
  const id = String(form.get('draft') ?? '');
  return /^obd_[0-9A-HJKMNP-TV-Z]{26}$/.test(id) ? id : undefined;
};

const BUSINESS_TYPES = [
  'individual',
  'proprietorship',
  'partnership',
  'private_limited',
  'public_limited',
  'llp',
  'trust',
  'society',
] as const;

const Business = z.object({
  legalName: z.string().trim().min(2).max(200),
  businessType: z.enum(BUSINESS_TYPES),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/),
  addressLine1: z.string().trim().min(3).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  addressCity: z.string().trim().min(2).max(100),
  addressState: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  addressPincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/),
  // Its own customer care and Udyam number (consumer-protection-2026.md CP1, CP3); core-api
  // checks the formats.
  carePhone: z.string().trim().max(20).optional(),
  careEmail: z.string().trim().max(200).optional(),
  udyamNumber: z.string().trim().max(19).optional(),
});

export async function saveBusiness(form: FormData) {
  const seller = await requireOwner(PAGE);
  const draftId = draftOf(form);
  const parsed = Business.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form', draft: draftId }, '#business');
  const b = parsed.data!;
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId: seller.org.id } },
    body: {
      legalName: b.legalName,
      businessType: b.businessType,
      pan: b.pan,
      gstClassification: 'registered',
      gstin: b.gstin,
      // Sellers supply goods; trades, areas and capacity are for vendors (network.md I3).
      suppliesMaterials: true,
      trades: [],
      servicePincodes: [],
      registeredAddress: {
        line1: b.addressLine1,
        line2: b.addressLine2 || null,
        city: b.addressCity,
        state: b.addressState,
        pincode: b.addressPincode,
      },
      ...disclosureOf(b),
      ...(draftId ? { whatsappDraftId: draftId } : {}),
    },
  });
  if (error) back({ error: errorCode(error), draft: draftId }, '#business');
  back({ notice: 'application_saved' }, '#review');
}

/** The business form's values kept through "Fill from GST records"; never the PAN. */
const KEPT = [
  'draft',
  'legalName',
  'businessType',
  'gstin',
  'addressLine1',
  'addressLine2',
  'addressCity',
  'addressState',
  'addressPincode',
  'carePhone',
  'careEmail',
  'udyamNumber',
] as const;

/**
 * "Fill from GST records" (gst-services.md §3, G1): back to the form with what was typed, where the
 * page looks the GSTIN up and fills the legal name and registered address. Nothing is saved.
 */
export async function fillFromGst(form: FormData) {
  await requireOwner(PAGE);
  redirect(withQuery(PAGE, fillQuery(form, KEPT)) + '#business');
}

export async function submitApplication() {
  const seller = await requireOwner(PAGE);
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/network/submit', {
    params: { path: { orgId: seller.org.id } },
  });
  if (error) back({ error: errorCode(error) }, '#review');
  back({ notice: 'application_submitted' });
}

const Payout = z.object({
  email: z.email(),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{9,18}$/),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
  holderName: z.string().trim().min(2).max(200),
});

export async function openPayoutAccount(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Payout.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form' }, '#payout');
  const { email, ...bank } = parsed.data!;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/network/payout-account', {
    params: { path: { orgId: seller.org.id } },
    body: { email, bank },
  });
  if (error) back({ error: errorCode(error) }, '#payout');
  back({ notice: 'payout_opened' }, '#payout');
}
