'use server';
// Pickup addresses (seller-hub.md Q1): R1-12's locations (offers.md §2, §3). A location keeps its
// code and city for ever; the owner adds, renames, closes and reopens them (Q4).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { LOCATION_ID, withQuery } from '../../../lib/paths';
import { pickupContactFrom } from '../../../lib/pickup';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/locations';

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

const NewLocation = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
  name: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  stateCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/),
});

export async function addLocation(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = NewLocation.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form' }, '#add');
  const pickup = pickupContactFrom(form.get('contactName'), form.get('contactPhone'));
  if (!pickup.ok) return back({ error: pickup.error }, '#add');
  const { line2, ...location } = parsed.data!;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId: seller.org.id } },
    body: {
      ...location,
      line2: line2 || null,
      ...(pickup.contact ? { pickupContact: pickup.contact } : {}),
    },
  });
  if (error) back({ error: errorCode(error) }, '#add');
  back({ notice: 'location_added' });
}

const Change = z.object({
  locationId: z.string().regex(LOCATION_ID),
  name: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/),
});

export async function changeLocation(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Change.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form' });
  const pickup = pickupContactFrom(form.get('contactName'), form.get('contactPhone'));
  if (!pickup.ok) return back({ error: pickup.error });
  const { locationId, line2, ...change } = parsed.data!;
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/locations/{locationId}', {
    params: { path: { orgId: seller.org.id, locationId } },
    body: {
      ...change,
      line2: line2 || null,
      ...(pickup.contact ? { pickupContact: pickup.contact } : {}),
    },
  });
  if (error) back({ error: errorCode(error) });
  back({ notice: 'location_saved' });
}

const Status = z.object({
  locationId: z.string().regex(LOCATION_ID),
  status: z.enum(['active', 'closed']),
});

export async function setLocationStatus(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Status.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form' });
  const { locationId, status } = parsed.data!;
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/locations/{locationId}', {
    params: { path: { orgId: seller.org.id, locationId } },
    body: { status },
  });
  if (error) back({ error: errorCode(error) });
  back({ notice: status === 'closed' ? 'location_closed' : 'location_reopened' });
}
