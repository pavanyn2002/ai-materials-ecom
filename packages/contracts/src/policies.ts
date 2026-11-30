// The site's published policies (docs/design/compliance.md K1). `web` renders them; Identity records
// the privacy notice's version with every consent. These are the shipped versions: the versions in
// force, and the numbers the policies state, are settings bound to their policy on core-api's
// register (configuration.md C7; `POLICY_FACTS` retired in R2-74). A change of substance
// is a new version with its own effective date. `reviewed` turns true when the owner records the
// legal review (plan §3); until then the page says the wording is under review.

export interface PolicyVersion {
  /** Recorded with consents; `YYYY-MM-vN`. */
  version: string;
  /** IST date from which this version applies. */
  effective: string;
  reviewed: boolean;
}

export const POLICY_SLUGS = ['privacy', 'terms', 'refunds', 'ranking'] as const;
export type PolicySlug = (typeof POLICY_SLUGS)[number];

export const POLICIES: Record<PolicySlug, PolicyVersion> = {
  privacy: { version: '2026-10-v1', effective: '2026-10-16', reviewed: false },
  terms: { version: '2026-10-v1', effective: '2026-10-16', reviewed: false },
  // v2: the materials claim window runs from the customer's own confirmation of delivery (R1-52).
  refunds: { version: '2026-10-v2', effective: '2026-10-17', reviewed: false },
  // 2026-11: every factor the ranking code uses, the paid one included, the buy box and product
  // search (consumer-protection-2026.md CP5).
  ranking: { version: '2026-11-v1', effective: '2026-11-03', reviewed: false },
};

/** What Identity records with a consent: the privacy notice the person was shown. */
export const PRIVACY_NOTICE_VERSION = POLICIES.privacy.version;

export const policyPath = (slug: PolicySlug) => `/policies/${slug}`;
