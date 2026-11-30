'use server';
// Adding a new effective version of pricing configuration (pricing.md §5, I4): a GST rate, a
// trade-tier discount, a tier by volume. Nothing is edited: each form appends a version from a
// date. Checked here first; core-api checks again, refuses past dates and audits. A commission or
// platform-fee rule is previewed first and added from its preview's page (adaptability.md §10.2,
// A6: settings/previews/actions.ts).
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { readLevyRate } from '../../../../lib/levy-rates';
import { parseTaxRate, parseTradeTier, parseVolumeRule } from '../../../../lib/pricing';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/admin/pricing';
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (anchor: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${withQuery(PAGE, params)}${anchor}`);

async function manager(anchor: string) {
  const staff = await requireStaff();
  if (!can(staff, 'pricing:manage')) back(anchor, { error: 'pricing_forbidden' });
  return coreApi(staff.token);
}

function done(anchor: string, error: unknown, notice: NoticeCode): never {
  if (error) back(anchor, { error: errorCode(error) });
  revalidatePath(PAGE);
  return back(anchor, { notice });
}

export async function addTaxRate(form: FormData) {
  const anchor = '#tax-rates';
  const api = await manager(anchor);
  const parsed = parseTaxRate(
    {
      code: text(form, 'code'),
      rateBps: text(form, 'rateBps'),
      effectiveFrom: text(form, 'effectiveFrom'),
    },
    new Date(),
  );
  if (!parsed.ok) back(anchor, { error: 'tax_rate' });
  else {
    const { error } = await api.POST('/admin/pricing/tax-rates', { body: parsed.body });
    done(anchor, error, 'tax_rate_added');
  }
}

export async function addTradeTier(form: FormData) {
  const anchor = '#trade-tiers';
  const api = await manager(anchor);
  const parsed = parseTradeTier(
    {
      tier: text(form, 'tier'),
      scope: text(form, 'scope'),
      percent: text(form, 'percent'),
      effectiveFrom: text(form, 'effectiveFrom'),
    },
    new Date(),
  );
  if (!parsed.ok) back(anchor, { error: 'trade_tier' });
  else {
    const { error } = await api.POST('/admin/pricing/trade-tiers', { body: parsed.body });
    done(anchor, error, 'tier_added');
  }
}

export async function addVolumeRule(form: FormData) {
  const anchor = '#volume-rules';
  const api = await manager(anchor);
  const parsed = parseVolumeRule(
    {
      tier: text(form, 'tier'),
      minSpend: text(form, 'minSpend'),
      effectiveFrom: text(form, 'effectiveFrom'),
    },
    new Date(),
  );
  if (!parsed.ok) back(anchor, { error: 'volume_rule' });
  else {
    const { error } = await api.POST('/admin/pricing/trade-volume-rules', { body: parsed.body });
    done(anchor, error, 'volume_rule_added');
  }
}

/**
 * A levy's rate for an HSN or SAC from a later day (adaptability.md §4.2, R3-15; FS-04): Finance's
 * (`config:tax:manage`). The levies in force are read again here, not taken from the form; core-api
 * checks the rate against the levy's computation and ceilings and audits it.
 */
export async function addLevyRate(form: FormData) {
  const anchor = '#levy-rates';
  const staff = await requireStaff();
  if (!can(staff, 'config:tax:manage')) return back(anchor, { error: 'forbidden' });
  const api = coreApi(staff.token);
  const levies = await api.GET('/admin/pricing/levies');
  if (!levies.data) return back(anchor, { error: errorCode(levies.error) });
  const codes = levies.data.levies.map((l) => l.code).filter((c) => c !== 'GST');
  const read = readLevyRate(form, codes, new Date());
  if (!read.ok) return back(anchor, { error: read.error });
  const { error } = await api.POST('/admin/pricing/levy-rates', { body: read.body });
  done(anchor, error, 'levy_rate_added');
}
