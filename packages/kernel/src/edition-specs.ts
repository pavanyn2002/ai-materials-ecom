// The editions' end-to-end specs (docs/design/editions.md §7, FE-05): each e2e and guide spec
// carries the editions it runs in as a Playwright tag. `@materials` or `@projects` runs only where
// that product is part of the edition, `@combined` (a journey across both products) only in
// Combined, and an untagged spec in every edition. Each app's playwright.config.ts leaves out the
// rest by `grepInvert`; a shared spec reads the edition to skip the steps of an absent product.
// Combined leaves nothing out (E4).
import { parseEdition, type Edition } from './edition';

/** The tags a spec may carry, one per product and one for the journeys that cross both. */
export const SPEC_TAGS = ['@materials', '@projects', '@combined'] as const;
export type SpecTag = (typeof SPEC_TAGS)[number];

/**
 * The edition a run of the specs is for: `PLATFORM_EDITION`, else `EDITION` (as the gate passes
 * it), else Combined. Anything else stops the run, as it would stop each service (E1).
 */
export const specEdition = (env: Readonly<Record<string, string | undefined>>): Edition =>
  parseEdition(env['PLATFORM_EDITION'] || env['EDITION']);

/** The tags an edition's run leaves out: the other product's and the crossing journeys'. */
const LEFT_OUT: Readonly<Record<Edition, readonly SpecTag[]>> = {
  combined: [],
  materials: ['@projects', '@combined'],
  projects: ['@materials', '@combined'],
};

/** The specs an edition's run leaves out, as Playwright's `grepInvert`; none in Combined. */
export function specsLeftOut(edition: Edition): RegExp | undefined {
  const tags = LEFT_OUT[edition];
  return tags.length === 0 ? undefined : new RegExp(`(${tags.join('|')})\\b`);
}
