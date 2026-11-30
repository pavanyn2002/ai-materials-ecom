// The homepage's facts (docs/design/re-skin.md, "Landing pages"): counts the page has already read
// from core-api, the CMS and Catalogue, said only when there is something to count. Nothing here is
// a fixed or invented number.

/** What the hero counts, in the order it says them. */
export const HOME_FACTS = ['services', 'cities', 'categories', 'quickJobs'] as const;

export type HomeFactKey = (typeof HOME_FACTS)[number];

export interface HomeFact {
  key: HomeFactKey;
  count: number;
}

/** The facts worth saying: each count above zero, in `HOME_FACTS` order. */
export function homeFacts(counts: Readonly<Record<HomeFactKey, number>>): HomeFact[] {
  return HOME_FACTS.filter((key) => Number.isFinite(counts[key]) && counts[key] > 0).map((key) => ({
    key,
    count: Math.floor(counts[key]),
  }));
}
