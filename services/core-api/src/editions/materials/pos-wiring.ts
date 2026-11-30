// The seller's counter (docs/design/seller-pos.md). Wired by the composition root (app.ts, R3-41);
// moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createPos, registerPosRoutes } from '../../modules/pos';
import { posPorts } from './pos-ports';
import type { Wiring } from '../../module-bag';

/** What posCore adds to the module bag. */
export interface PosCoreModules {
  pos: ReturnType<typeof createPos>;
}

export function posCore({ deps, m }: Wiring): PosCoreModules {
  // The seller's counter (docs/design/seller-pos.md §6): bills on Commerce's stock.
  const pos = createPos({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: posPorts({
      commerce: m.commerce,
      commercePorts: m.commerceDeps.ports,
      catalogue: m.catalogue,
      pricing: m.pricing,
      settings: deps.settings,
    }),
  });
  return {
    pos,
  };
}

export function posRoutes(app: ZodApp, { m }: Wiring): void {
  // The seller's counter (docs/design/seller-pos.md §4, R2-50).
  registerPosRoutes(app, m.pos);
}
