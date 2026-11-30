// The visitor's address for the services (R1-52): Next keeps the load balancer's X-Forwarded-For
// (or sets the socket's address), and the services believe it from private hops only, so per-client
// limits such as sign-in codes count this visitor rather than the app's server.
import 'server-only';
import { headers } from 'next/headers';

export async function forwardedFor(): Promise<string | undefined> {
  return (await headers()).get('x-forwarded-for') ?? undefined;
}
