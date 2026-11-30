// Ops' route handlers answer Ops' own pages only (R1-52 APP-8). The session cookie is SameSite=Lax,
// but a sibling subdomain counts as the same site, so a write must also carry Ops' own Origin,
// which browsers send on every POST. Server only.
import { config } from './server';

/** Whether a write comes from Ops' own pages; a request with no Origin does not. */
export const fromOps = (request: Request): boolean =>
  request.headers.get('origin') === new URL(config().OPS_URL).origin;
