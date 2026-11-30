// The scopes a commission rule is looked up in (docs/design/pricing.md §6), built in one place so
// every release, checkout and preview asks Pricing in the same order and cannot drift apart.

export interface RuleScopeInput {
  /** The payee's organisation: its own rule (`party:`) beats every other. */
  partyOrgId?: string | null | undefined;
  /** A service's code (`service:`), for vendor work. */
  serviceCode?: string | undefined;
  /**
   * Its categories, nearest first (`category:`): a goods line's category and its ancestors, or a
   * service's group (the only level services have).
   */
  categoryPath?: readonly string[] | undefined;
}

/**
 * Most specific first, as `pickByScope` reads them: the party, the service, its categories nearest
 * first, then `default`. Absent parts are left out.
 */
export function ruleScopes(input: RuleScopeInput): string[] {
  return [
    ...(input.partyOrgId ? [`party:${input.partyOrgId}`] : []),
    ...(input.serviceCode ? [`service:${input.serviceCode}`] : []),
    ...(input.categoryPath ?? []).map((id) => `category:${id}`),
    'default',
  ];
}
