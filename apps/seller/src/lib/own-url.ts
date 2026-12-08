// One of this app's own pages as an absolute address, for a route handler's redirect (FI-12).
// Behind a reverse proxy that ends TLS, the request's URL carries the server's inner address
// (`http://localhost:<port>`), not the one the visitor typed, and a route handler's redirect is
// sent as written: built from the request, it would send the browser to that inner address. So
// it is built from the address this app is configured to be reached at.
import { env } from './config';

export const ownUrl = (path: string): URL => new URL(path, env().SELLER_URL);
