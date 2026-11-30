// Materials off (editions.md §4.2, §5; E7): what the shared modules and Projects get in place of
// Materials' builder when the edition leaves Materials out, and all that is left of it in a product
// cut without Materials (FE-06 keeps this file). Each reader answers as if Materials held nothing.
import type { Wiring } from '../module-bag';
import type { MaterialsLinks, MaterialsRegistry } from './links';
import { materialsReadersOff } from './readers';

/** Materials' registry entries with Materials cut: none. */
export const MATERIALS_OFF_REGISTRY: MaterialsRegistry = {
  prompts: { boqMatch: [], drafts: [], late: [] },
  settings: {
    commerce: [],
    listing: [],
    logistics: [],
    board: [],
    ads: [],
    posLimit: [],
    rental: [],
  },
  groups: { logistics: [], commerce: [] },
  approvals: { campaign: [], goodwill: [] },
  documents: [],
  adapters: [],
  customRecords: [],
};

/** Materials' readers with Materials off: nothing found. */
export function materialsOff(w: Wiring): MaterialsLinks {
  return {
    ...materialsReadersOff(w),
    statementSubjects: async () => new Map(),
    support: { placeOfOrder: async () => null, orderCustomer: async () => undefined },
  };
}
