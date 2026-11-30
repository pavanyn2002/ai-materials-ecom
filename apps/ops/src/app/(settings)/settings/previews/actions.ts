'use server';
// Previews from the console (adaptability.md §10.2, A6; R3-37): a draft's preview made in core-api
// and shown on its own page before a second person activates the draft, and a commission or
// platform-fee rule previewed from the pricing page, then added exactly as it was previewed.
// core-api checks who may preview what, and refuses an activation without a fresh preview.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { parseRule } from '../../../../lib/pricing';
import { DRAFT_ID, PREVIEW_ID, previewReturn } from '../../../../lib/previews';
import { can, coreApi, requireStaff } from '../../../../lib/server';

type PreviewBody = {
  settings?: string[];
  items?: string[];
  pricingRules?: {
    kind: 'commission' | 'platform_fee';
    scope: string;
    rateBps?: number;
    amountPaise?: string;
    /** Omitted: from when it is added. */
    effectiveFrom?: string;
  }[];
};

/** The preview made, or the refusal's code; an outage reads as unavailable. */
async function made(token: string, body: PreviewBody): Promise<{ id?: string; error?: string }> {
  try {
    const { data, error } = await coreApi(token).POST('/admin/customise/previews', { body });
    return data ? { id: data.id } : { error: errorCode(error) };
  } catch {
    return { error: 'preview_unavailable' };
  }
}

const shown = (id: string, returnTo: string) =>
  withQuery(`/settings/previews/${id}`, { notice: 'preview_made', returnTo });

/** One draft's preview (a setting's value or a definition's revision), then its page. */
export async function previewDraft(form: FormData) {
  const staff = await requireStaff();
  const back = previewReturn(form.get('returnTo'));
  const id = form.get('id');
  if (typeof id !== 'string' || !DRAFT_ID.test(id)) redirect(withQuery(back, { error: 'form' }));
  if (!can(staff, 'customise:read')) redirect(withQuery(back, { error: 'preview_forbidden' }));
  const body = id.startsWith('cfv_') ? { settings: [id] } : { items: [id] };
  const result = await made(staff.token, body);
  if (!result.id) redirect(withQuery(back, { error: result.error ?? 'failed' }));
  redirect(shown(result.id, back));
}

/** The pricing page's new rule: previewed first, added from the preview's page (A6). */
export async function previewRule(form: FormData) {
  const staff = await requireStaff();
  const back = '/admin/pricing';
  if (!can(staff, 'pricing:manage') || !can(staff, 'customise:read')) {
    redirect(`${withQuery(back, { error: 'preview_forbidden' })}#rules`);
  }
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const parsed = parseRule(
    {
      kind: text('kind'),
      scope: text('scope'),
      percent: text('percent'),
      amount: text('amount'),
      effectiveFrom: text('effectiveFrom'),
    },
    new Date(),
  );
  if (!parsed.ok) redirect(`${withQuery(back, { error: 'pricing_rule' })}#rules`);
  // A rule from now is previewed from when it is added, so it is read first and starts when added
  // (a fixed start soon after the preview would pass while it is read: EFFECTIVE_IN_PAST).
  const { effectiveFrom, ...rest } = parsed.body;
  const rule = text('effectiveFrom') === '' ? rest : { ...rest, effectiveFrom };
  const result = await made(staff.token, { pricingRules: [rule] });
  if (!result.id) redirect(`${withQuery(back, { error: result.error ?? 'failed' })}#rules`);
  redirect(shown(result.id, back));
}

/** The rule added, or the refusal's code; an outage reads as unavailable. */
async function added(
  token: string,
  body: NonNullable<PreviewBody['pricingRules']>[number],
): Promise<string | null> {
  try {
    const { error } = await coreApi(token).POST('/admin/pricing/rules', { body });
    return error ? errorCode(error) : null;
  } catch {
    return 'preview_unavailable';
  }
}

const RULE_KIND = /^(commission|platform_fee)$/;
const BPS = /^\d{1,5}$/;
const PAISE = /^\d{1,15}$/;

/**
 * A previewed rule added as it was previewed (its values from the preview's own page); core-api
 * finds the preview by the rule's values and refuses a stale one (PREVIEW_STALE).
 */
export async function addPreviewedRule(form: FormData) {
  const staff = await requireStaff();
  const previewId = String(form.get('previewId') ?? '');
  const page = PREVIEW_ID.test(previewId) ? `/settings/previews/${previewId}` : '/admin/pricing';
  if (!can(staff, 'pricing:manage')) redirect(withQuery(page, { error: 'pricing_forbidden' }));
  const field = (name: string) => String(form.get(name) ?? '');
  const kind = field('kind');
  const rate = field('rateBps');
  const amount = field('amountPaise');
  const effectiveFrom = field('effectiveFrom');
  const valid =
    RULE_KIND.test(kind) &&
    (rate === '' ? PAISE.test(amount) : BPS.test(rate) && amount === '') &&
    (effectiveFrom === '' || !Number.isNaN(Date.parse(effectiveFrom)));
  if (!valid) redirect(withQuery(page, { error: 'pricing_rule' }));
  const refused = await added(staff.token, {
    kind: kind as 'commission' | 'platform_fee',
    scope: field('scope'),
    ...(rate === '' ? { amountPaise: amount } : { rateBps: Number(rate) }),
    // None: from when it is added, as it was previewed.
    ...(effectiveFrom === '' ? {} : { effectiveFrom }),
  });
  if (refused) redirect(withQuery(page, { error: refused }));
  revalidatePath('/admin/pricing');
  redirect(`${withQuery('/admin/pricing', { notice: 'rule_added' })}#rules`);
}
