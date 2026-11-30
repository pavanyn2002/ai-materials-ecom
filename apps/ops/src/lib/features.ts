// The Features page's words (docs/design/platform-mode.md §4, §6; TV-01, TP-00): the deployment
// mode, the gates it sets, and each optional feature's state and warnings. Pure, for its tests.
// Beside the mode, the edition (editions.md §4.1, §4.4): which product this deployment is, shown
// read-only, and the features of a product it leaves out marked off in this edition.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { EDITION_PARTS, type Edition, type EditionPart } from '@platform/kernel';

export type FeaturesPage =
  CoreApiPaths['/admin/features']['get']['responses'][200]['content']['application/json'];
export type PlatformPage =
  CoreApiPaths['/admin/platform']['get']['responses'][200]['content']['application/json'];
export type FeatureView = FeaturesPage['catalogue'][number];
type Mode = FeaturesPage['mode'];

export const MODE_NAMES: Record<Mode, string> = {
  saas: 'Marketplace (SaaS)',
  company: 'One company',
};

export const MODE_HELP: Record<Mode, string> = {
  saas: 'The operator runs a marketplace for many businesses: vendors and sellers sign themselves up, buy Pro and are billed per project.',
  company:
    'One construction company owns this deployment: it is the operator and the main contractor, its clients are the customers, and its subcontractors and suppliers are invited.',
};

/** The mode's gates in words (the kernel's table). */
export const GATE_NAMES: Record<string, string> = {
  partnerSelfOnboarding: 'Vendors and sellers sign themselves up',
  proPlans: 'Vendors buy Pro',
  projectBilling: 'Vendors pay per active project',
  publicDirectory: 'Public directory of vendors',
  operatorMatching: 'Ops match requests to vendors',
  vendorWorkspaces: 'Vendors run projects for their own clients',
  materialsMarketplace: 'Materials storefront and Seller Hub',
};

export const gateName = (gate: string) => GATE_NAMES[gate] ?? gate;
export const onText = (on: boolean) => (on ? 'On' : 'Off');

/** The state shown for a feature: on, off, or off because the mode closes it. */
export function stateOf(f: Pick<FeatureView, 'on' | 'value' | 'gateOn'>): {
  word: string;
  tone: 'success' | 'neutral' | 'warning';
} {
  if (!f.gateOn) return { word: 'Off in this mode', tone: 'neutral' };
  return f.on ? { word: 'On', tone: 'success' } : { word: 'Off', tone: 'neutral' };
}

export const EDITION_NAMES: Record<Edition, string> = {
  combined: 'Combined (materials and projects)',
  materials: 'Materials',
  projects: 'Projects',
};

export const EDITION_HELP: Record<Edition, string> = {
  combined:
    'The whole platform: the materials business (store, Seller Hub, delivery, trade buying) and the building-work business (projects, services, Pro), with the links between them.',
  materials:
    'The materials business alone: the store, suppliers in Seller Hub, delivery, returns and trade buying. Projects, services and Pro are not part of this product.',
  projects:
    'The building-work business alone: hiring professionals, milestone projects, design and the contractor’s tools in Pro. The store and Seller Hub are not part of this product.',
};

const isPart = (name: string): name is EditionPart => Object.hasOwn(EDITION_PARTS, name);

/**
 * The part of the edition a feature belongs to: the module its key starts with (`commerce.…`,
 * `rentals.…`), or the store when the materials gate closes it; null for the shared base.
 */
export function featurePart(f: Pick<FeatureView, 'key' | 'gate'>): EditionPart | null {
  const head = f.key.split('.')[0] ?? '';
  if (isPart(head) && EDITION_PARTS[head] !== 'shared') return head;
  return f.gate === 'materialsMarketplace' ? 'commerce' : null;
}

/** The state shown in this edition: off in this edition before anything the mode says. */
export function editionStateOf(
  f: Pick<FeatureView, 'key' | 'gate' | 'on' | 'value' | 'gateOn'>,
  parts: Readonly<Partial<Record<EditionPart, boolean>>>,
): { word: string; tone: 'success' | 'neutral' | 'warning'; inEdition: boolean } {
  const part = featurePart(f);
  if (part !== null && parts[part] === false) {
    return { word: 'Off in this edition', tone: 'neutral', inEdition: false };
  }
  return { ...stateOf(f), inEdition: true };
}

/** The partner kinds Ops may open in this edition (editions.md E-D9). */
export function partnerKinds(
  parts: Readonly<Partial<Record<EditionPart, boolean>>>,
): { value: 'vendor' | 'seller'; label: string }[] {
  return [
    ...(parts['network.pro'] !== false
      ? [{ value: 'vendor' as const, label: 'Vendor (subcontractor or service business)' }]
      : []),
    ...(parts['network.sellers'] !== false
      ? [{ value: 'seller' as const, label: 'Seller (supplier of materials)' }]
      : []),
  ];
}

/** Why Ops should look before switching: what it needs that is off, and the review it waits for. */
export function warningsOf(
  f: Pick<FeatureView, 'missing' | 'reviewFirst' | 'value'>,
  labelOf: (key: string) => string,
): string[] {
  return [
    ...(f.missing.length > 0 && f.value
      ? [
          `Needs ${f.missing.map(labelOf).join(', ')}, which is off: it does little until that is on.`,
        ]
      : f.missing.length > 0
        ? [`Needs ${f.missing.map(labelOf).join(', ')} on first.`]
        : []),
    ...(f.reviewFirst
      ? ['A money or contract term: switch it on only after the lawyer and CA have reviewed it.']
      : []),
  ];
}

/** Features that depend on `key` and are on: what switching it off leaves without it. */
export const dependents = (all: readonly FeatureView[], key: string): FeatureView[] =>
  all.filter((f) => f.on && f.dependsOn.includes(key));
