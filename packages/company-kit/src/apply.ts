// What `kit:apply` does with a checked kit (FE-10, docs/design/company-kit.md §5): the files it
// writes into the tree (the brand file and the logos), and what it sends to a running deployment
// (the configuration package, cities and service lines), each as plain data the CLI carries out.
import { brandConfigSource, BRAND_SOURCE_PATH } from './brand-source';
import type { KitCity, KitServiceLine } from './company';
import { kitPackage, type KitPackage } from './configuration';
import type { Kit } from './kit';
import { LOGO_SLOTS } from './logos';

export type FileWrite =
  | { path: string; text: string; bytes?: undefined }
  | { path: string; bytes: Uint8Array; text?: undefined };

export interface BuildPlan {
  writes: FileWrite[];
  /** Targets left out because the tree lacks their folder (an app the product does not have). */
  skipped: string[];
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** The files the build writes; `folderExists` answers for the repository's tree. */
export function buildPlan(kit: Kit, folderExists: (folder: string) => boolean): BuildPlan {
  const writes: FileWrite[] = [{ path: BRAND_SOURCE_PATH, text: brandConfigSource(kit.brand) }];
  const skipped: string[] = [];
  for (const slot of LOGO_SLOTS) {
    const bytes = kit.logos[slot.file];
    if (!bytes) continue;
    for (const target of slot.targets) {
      if (folderExists(folderOf(target))) writes.push({ path: target, bytes });
      else skipped.push(target);
    }
  }
  return { writes, skipped };
}

/** What a running deployment is asked to take: nothing of it is in force until a person says so. */
export interface CompanySetup {
  /** Null when configuration.json sets nothing. */
  package: KitPackage | null;
  cities: KitCity[];
  serviceLines: KitServiceLine[];
}

export function companySetup(kit: Kit, now: Date): CompanySetup {
  const hasSettings = Object.keys(kit.configuration.settings).length > 0;
  return {
    package: hasSettings ? kitPackage(kit.configuration, now) : null,
    cities: kit.company.cities,
    serviceLines: kit.company.serviceLines,
  };
}
