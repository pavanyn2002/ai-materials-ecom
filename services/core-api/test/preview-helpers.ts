// Previews for tests whose activations A6 asks one of (docs/design/adaptability.md §10.2; R3-37):
// the route Ops' second person uses before activating, called as a Customise reader who reads
// settings and pricing, through the app itself (as other tests call routes the generated client
// does not have until contracts are regenerated). A test about previews calls the routes directly.
import type { Harness } from './harness';

/** The previewer: reads Customise, the register and pricing (the harness's `staff-previewer`). */
export const PREVIEWER = 'staff-previewer';

/** A commission or platform-fee rule as `POST /admin/pricing/rules` takes it. */
export interface PricingRuleBody {
  kind: 'commission' | 'platform_fee';
  scope: string;
  rateBps?: number;
  amountPaise?: string;
  effectiveFrom: string;
}

export interface PreviewDrafts {
  /** Setting values' drafts (`cfv_…`). */
  settings?: string[];
  /** Definition revisions' drafts (`cfi_…`). */
  items?: string[];
  pricingRules?: PricingRuleBody[];
}

/** A fresh preview of these drafts (A6); its id. Throws with core-api's refusal. */
export async function previewDrafts(
  h: Pick<Harness, 'app'>,
  drafts: PreviewDrafts,
  token = PREVIEWER,
): Promise<string> {
  const res = await h.app.inject({
    method: 'POST',
    url: '/admin/customise/previews',
    headers: { authorization: `Bearer ${token}` },
    payload: { ...drafts },
  });
  if (res.statusCode !== 201) throw new Error(`preview refused (${res.statusCode}): ${res.body}`);
  return (res.json() as { id: string }).id;
}

/**
 * A commission or platform-fee rule added as Ops add one since R3-37: previewed first (A6), then
 * posted by `client`; answers the post as the client does.
 */
export async function addPricingRule(
  h: Pick<Harness, 'app'>,
  client: ReturnType<Harness['client']>,
  body: PricingRuleBody,
) {
  await previewDrafts(h, { pricingRules: [body] });
  return client.POST('/admin/pricing/rules', { body });
}
