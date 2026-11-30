// GSTIN look-ups and e-way bills (docs/design/gst-services.md). Wired by the composition root
// (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { registerGstRoutes, unavailableGstServices } from './modules/gst';
import { gstOf } from './providers-wiring';
import type { Wiring } from './module-bag';

export function gstRoutes(app: ZodApp, { deps }: Wiring): void {
  registerGstRoutes(app, gstOf(deps) ?? unavailableGstServices());
}
