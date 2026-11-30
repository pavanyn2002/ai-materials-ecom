'use server';
// Role assignment. Identity checks roles:assign and records the change in its audit log; Ops
// only forwards the choice and reports the outcome.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { CITY_SLUG, STAFF_CITIES_MAX } from '@platform/contracts/cities';
import { z } from 'zod';
import { citiesMessage } from '../../../../lib/cities';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, identity, requireStaff } from '../../../../lib/server';

export interface RoleResult {
  ok: boolean;
  message: string;
}

const Input = z.object({
  userId: z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/),
  roles: z.array(z.enum(['admin', 'finance', 'support', 'ops'])).max(4),
});

export async function assignRoles(
  _previous: RoleResult | null,
  form: FormData,
): Promise<RoleResult> {
  const staff = await requireStaff();
  const input = Input.safeParse({ userId: form.get('userId'), roles: form.getAll('roles') });
  if (!input.success) return { ok: false, message: 'That role change is not valid.' };
  const res = await identity(staff.token).PUT('/admin/staff/{userId}/roles', {
    params: { path: { userId: input.data.userId } },
    body: { roles: input.data.roles },
  });
  if (!res.data) {
    const message = (res.error as { error?: { message?: string } } | undefined)?.error?.message;
    return { ok: false, message: message ?? 'Roles were not saved. Try again.' };
  }
  revalidatePath('/admin/staff');
  revalidatePath('/audit');
  return { ok: true, message: `Roles saved: ${res.data.roles.join(', ') || 'none'}.` };
}

const CitiesInput = z.object({
  userId: z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/),
  scope: z.enum(['all', 'some']),
  cities: z.array(z.string().regex(CITY_SLUG)).max(STAFF_CITIES_MAX),
});

/**
 * The cities a staff member works in (docs/design/cities.md C7): the ticked cities, applied at
 * once, or every city, which a second admin approves. No ticked city with "these cities" is
 * refused here, never read as every city. Identity checks roles:assign and audits the change;
 * core-api enforces the scope.
 */
export async function assignCities(
  _previous: RoleResult | null,
  form: FormData,
): Promise<RoleResult> {
  const staff = await requireStaff();
  const input = CitiesInput.safeParse({
    userId: form.get('userId'),
    scope: form.get('scope'),
    cities: form.getAll('cities'),
  });
  if (!input.success) return { ok: false, message: 'That city change is not valid.' };
  if (input.data.scope === 'some' && input.data.cities.length === 0) {
    return { ok: false, message: 'Tick at least one city, or choose every city.' };
  }
  const res = await identity(staff.token).PUT('/admin/staff/{userId}/cities', {
    params: { path: { userId: input.data.userId } },
    body: input.data.scope === 'all' ? { allCities: true } : { cities: input.data.cities },
  });
  if (!res.data) {
    const message = (res.error as { error?: { message?: string } } | undefined)?.error?.message;
    return { ok: false, message: message ?? 'Cities were not saved. Try again.' };
  }
  revalidatePath('/admin/staff');
  revalidatePath('/audit');
  return { ok: true, message: citiesMessage(res.data) };
}

const USER_ID = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Disables a staff member (identity.md §5, FS-03): Identity ends their sessions, refuses the last
 * admin and anyone outside a scoped admin's cities, and audits it. The route takes no reason.
 */
export async function disableStaff(form: FormData) {
  const userId = String(form.get('userId') ?? '');
  const back = (params: { notice?: string; error?: string }): never =>
    redirect(withQuery('/admin/staff', params));
  if (!USER_ID.test(userId)) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'staff:manage')) return back({ error: 'staff_forbidden' });
  // Another admin disables you: the page never offers it, and a crafted form is refused here.
  if (userId === staff.userId) return back({ error: 'staff_self' });
  const { error } = await identity(staff.token).POST('/admin/staff/{userId}/disable', {
    params: { path: { userId } },
  });
  if (error) return back({ error: errorCode(error) });
  revalidatePath('/audit');
  back({ notice: 'staff_disabled' });
}
