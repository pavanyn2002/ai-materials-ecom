// The POS's public API (docs/design/seller-pos.md): a seller's counter on the marketplace's stock.
// Other modules reach it only through what is exported here; app.ts wires its ports.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import { createPosBills } from './bills';
import { createPosDevices } from './devices';
import type { PosPorts } from './ports';
import { createPosReports } from './reports';
import { registerPosRoutes } from './routes';

export * from './rules';
export * from './report-rules';
export * from './settings';
export type { Actor as PosActor, PosItem, PosLocation, PosPorts, PosSeller } from './ports';
export type { BillInput, SyncOutcome } from './bills';
export {
  posBills,
  posDevices,
  posNumberBlocks,
  posReturns,
  posSeries,
  posSettings,
  type PosBill,
  type PosBlock,
  type PosDevice,
  type PosReturn,
} from './schema';

export interface PosDeps {
  db: Db;
  clock: Clock;
  ports: PosPorts;
  /** The register; unset (tools, tests): the shipped defaults. */
  settings?: SettingsReader | undefined;
}

/** The POS's services, wired once. */
export function createPos(deps: PosDeps) {
  const devices = createPosDevices(deps);
  const bills = createPosBills({ ...deps, devices });
  const reports = createPosReports({ db: deps.db, bills });
  return { devices, bills, reports, ports: deps.ports, clock: deps.clock };
}

export type Pos = ReturnType<typeof createPos>;

export { registerPosRoutes };
