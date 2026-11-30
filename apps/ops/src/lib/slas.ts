// The SLAs in force, for the SLA page (ops-operations.md §5; configuration.md §10 S3): the
// registry's keys tagged `sla`, each with its value now and a link to change it in the Settings
// console. Nothing here copies a limit; core-api's register holds them. Pure: unit-tested.
import { groupSlug, valueText, type SettingDefinition, type SettingListing } from './settings';

/** A key's values by scope: the console's listing, or the SLA read's narrower one. */
export type SlaValues = Pick<SettingListing, 'key'> & {
  scopes: readonly Pick<SettingListing['scopes'][number], 'scope' | 'value'>[];
};

export interface SlaRow {
  key: string;
  /** The console's own words for it. */
  label: string;
  /** Where it sits in the console ("Support › Grievances"). */
  group: string;
  help: string;
  /** The default scope's value in words, or "—" when it could not be read. */
  limit: string;
  /** Scopes with a value of their own (a category, a service), beside the default. */
  scoped: number;
  /** The console page that changes it; null for staff who cannot open the console. */
  href: string | null;
}

/** Every SLA in the registry's order, with its value in force from `listings`. */
export function slaRows(
  definitions: readonly SettingDefinition[],
  listings: readonly SlaValues[],
  /** Whether the reader may open the Settings console (config:read). */
  opensConsole = true,
): SlaRow[] {
  const byKey = new Map(listings.map((listing) => [listing.key, listing]));
  return definitions
    .filter((d) => d.tags.includes('sla'))
    .map((d) => {
      const scopes = byKey.get(d.key)?.scopes ?? [];
      const inForce = scopes.find((s) => s.scope === 'default');
      return {
        key: d.key,
        label: d.label,
        group: d.group,
        help: d.help,
        limit: inForce ? valueText(d.type, inForce.value) : '—',
        scoped: scopes.filter((s) => s.scope !== 'default').length,
        href: opensConsole ? `/settings/${groupSlug(d.group)}` : null,
      };
    });
}
