// One of Ops' own pages as an absolute address, for a route handler's redirect (FI-12). Behind a
// reverse proxy that ends TLS, the request's URL carries the server's inner address
// (`http://localhost:<port>`), not the one staff typed, and a route handler's redirect is sent as
// written: built from the request, it would send the browser to that inner address. So it is
// built from the address Ops is configured to be reached at, as the sign-in routes' are.
import { config } from './server';

export const ownUrl = (path: string): URL => new URL(path, config().OPS_URL);
