// A category's installation (docs/design/installation.md §2, Q1): the quick-job package that
// installs its products, its own or the nearest ancestor's, and the packages Ops may choose.
// Pure: unit-tested.
import type { Category } from './catalogue';

export const PACKAGE_ID = /^pkg_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A package as the installation select offers it. */
export interface PackageChoice {
  id: string;
  name: string;
  unit: string;
}

/** The package installing this category's products, and the category naming it; null for none. */
export function installationOf(
  categories: readonly Pick<Category, 'id' | 'parentId' | 'installationPackageId'>[],
  id: string,
): { packageId: string; fromId: string } | null {
  const byId = new Map(categories.map((c) => [c.id, c]));
  for (let c = byId.get(id); c; c = c.parentId ? byId.get(c.parentId) : undefined) {
    if (c.installationPackageId) return { packageId: c.installationPackageId, fromId: c.id };
  }
  return null;
}

/** Active packages booked as quick jobs (core-api refuses the others), by name. */
export function quickJobPackages(
  packages: readonly {
    id: string;
    name: string;
    unit: string;
    status: string;
    jobMinutes: number | null;
  }[],
): PackageChoice[] {
  return packages
    .filter((p) => p.status === 'active' && p.jobMinutes !== null)
    .map((p) => ({ id: p.id, name: p.name, unit: p.unit }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
