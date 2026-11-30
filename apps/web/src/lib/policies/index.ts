// The site's policies (docs/design/compliance.md K1): the versions shipped in @platform/contracts
// (pages show the version in force from the settings, configuration.md C7), and the wording here.
// Each policy is a list of sections, so its page can list them and link to each.
import { brand as shipped, type BrandConfig } from '@brand/config';
import { POLICIES, policyPath, POLICY_SLUGS, type PolicySlug } from '@platform/contracts/policies';
import type { ReactNode } from 'react';
import { privacyFor } from './privacy';
import { rankingFor } from './ranking';
import { refunds } from './refunds';
import { termsFor } from './terms';
import { SHIPPED_POLICY_FACTS, type PolicyFacts } from '../public-settings';

export interface PolicySection {
  id: string;
  heading: string;
  body: ReactNode;
}

export interface PolicyText {
  title: string;
  /** One line for the list of policies and the page's description. */
  summary: string;
  sections: PolicySection[];
}

/**
 * Each policy's text for a brand and the numbers it publishes: the legal entity and grievance
 * officer in force (R2-75), and the settings in force (configuration.md C7, R2-74).
 */
const TEXTS: Record<PolicySlug, (brand: BrandConfig, facts: PolicyFacts) => PolicyText> = {
  privacy: (brand, facts) => privacyFor(brand, facts),
  terms: termsFor,
  refunds: (_brand, facts) => refunds(facts),
  ranking: rankingFor,
};

// The version and its date come from the settings (publishedPolicies), never from here.
export const policiesFor = (brand: BrandConfig, facts: PolicyFacts = SHIPPED_POLICY_FACTS) =>
  POLICY_SLUGS.map((slug) => ({
    slug,
    path: policyPath(slug),
    reviewed: POLICIES[slug].reviewed,
    ...TEXTS[slug](brand, facts),
  }));

/** The policies as the shipped brand has them (lists and tests that need no brand). */
export const policies = policiesFor(shipped);

export type Policy = (typeof policies)[number];

export const policyOf = (
  slug: string,
  brand: BrandConfig = shipped,
  facts: PolicyFacts = SHIPPED_POLICY_FACTS,
): Policy | undefined => policiesFor(brand, facts).find((policy) => policy.slug === slug);

/** `2026-10-16` as "16 October 2026". */
export const longDate = (isoDate: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );
