'use server';
// Cities (docs/design/cities.md §3, §4.1): add one, change its service area, launch, pause or
// resume it. core-api checks cities:manage again and audits each change; each comes back with a
// notice or the refusal as a code.
import { CITY_SLUG } from '@platform/contracts/cities';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prefixesFrom, readNewCity, statesFrom } from '../../../../lib/cities';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, publicSettings, requireStaff } from '../../../../lib/server';

const LIST = '/admin/cities';
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const go = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(LIST, params));

async function manager() {
  const staff = await requireStaff();
  if (!can(staff, 'cities:manage')) go({ error: 'cities_forbidden' });
  return coreApi(staff.token);
}

/** The city and version the form is about. */
function target(form: FormData): { slug: string; version: number } {
  const slug = text(form, 'slug');
  const version = Number(text(form, 'version'));
  if (!CITY_SLUG.test(slug) || !Number.isInteger(version) || version < 1) go({ error: 'form' });
  return { slug, version };
}

export async function createCity(form: FormData) {
  const api = await manager();
  // The states in force (adaptability.md §4.1): a territory added from a date is offered from then.
  const read = readNewCity(
    {
      slug: text(form, 'slug'),
      name: text(form, 'name'),
      stateCode: text(form, 'stateCode'),
      prefixes: text(form, 'prefixes'),
    },
    statesFrom(await publicSettings()),
  );
  if (!read.ok) return go({ error: 'city_form' });
  const { error } = await api.POST('/admin/cities', { body: read.body });
  if (error) return go({ error: errorCode(error) });
  revalidatePath(LIST);
  go({ notice: 'city_created' });
}

export async function saveCityArea(form: FormData) {
  const { slug, version } = target(form);
  const api = await manager();
  const prefixes = prefixesFrom(text(form, 'prefixes'));
  if (!prefixes) return go({ error: 'city_form' });
  const { error } = await api.PATCH('/admin/cities/{slug}', {
    params: { path: { slug } },
    body: { pincodePrefixes: prefixes, version },
  });
  if (error) return go({ error: errorCode(error) });
  revalidatePath(LIST);
  go({ notice: 'city_saved' });
}

export async function moveCity(form: FormData) {
  const { slug, version } = target(form);
  const status = text(form, 'status');
  if (status !== 'live' && status !== 'paused') return go({ error: 'form' });
  const api = await manager();
  const { error } = await api.POST('/admin/cities/{slug}/status', {
    params: { path: { slug } },
    body: { status, version },
  });
  if (error) return go({ error: errorCode(error) });
  revalidatePath(LIST);
  go({ notice: status === 'live' ? 'city_launched' : 'city_paused' });
}
