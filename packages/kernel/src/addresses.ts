// Public addresses and URLs (seller-api.md W1, adaptability.md §8): whether an address is public
// unicast, and whether a URL is `https` to a public host with no credentials. Shared by the
// sellers' webhooks and provider adapters whose endpoint is a setting. Server-only (node:net).
import { BlockList, isIP } from 'node:net';

// Two lists: node's BlockList matches an IPv4 address against IPv4-mapped IPv6 rules too, so one
// list holding ::ffff:0:0/96 would refuse every IPv4 address.
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED_V4.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  // Unspecified, loopback and the deprecated IPv4-compatible ::a.b.c.d.
  ['::', 96],
  ['::ffff:0:0', 96],
  // IPv4-translated (SIIT, ::ffff:0:a.b.c.d): no IPv4 form of it is public to us.
  ['::ffff:0:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED_V6.addSubnet(net, prefix, 'ipv6');
}

/** An IPv4 address inside an IPv4-mapped IPv6 one (`::ffff:a.b.c.d` or `::ffff:7f00:1`). */
function mappedV4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1]!;
  const hex = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex) return null;
  const high = parseInt(hex[1]!, 16);
  const low = parseInt(hex[2]!, 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

/**
 * W1: whether an address is a public unicast one. Loopback, private, CGNAT, link-local,
 * unique-local, multicast, unspecified, documentation and benchmark ranges are not, nor their
 * IPv4-mapped forms; anything that does not parse is not.
 */
export function isPublicAddress(address: string): boolean {
  const unbracketed = address.replace(/^\[|\]$/g, '');
  const family = isIP(unbracketed);
  if (family === 4) return !BLOCKED_V4.check(unbracketed, 'ipv4');
  if (family !== 6) return false;
  const v4 = mappedV4(unbracketed);
  if (v4) return isIP(v4) === 4 && !BLOCKED_V4.check(v4, 'ipv4');
  return !BLOCKED_V6.check(unbracketed, 'ipv6');
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|home\.arpa)$/;

/** Why a URL is not `https` to a public host without credentials. */
export type PublicUrlProblem = 'not_https' | 'credentials' | 'local_host' | 'private_address';

/**
 * W1: an `https` URL without credentials whose host is not a local name or a non-public address
 * literal; null when it is one. A name's addresses are checked when it is resolved, not here.
 */
export function publicUrlProblem(url: URL): PublicUrlProblem | null {
  if (url.username || url.password) return 'credentials';
  if (url.protocol !== 'https:') return 'not_https';
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) {
    return isPublicAddress(host) ? null : 'private_address';
  }
  if (!host.includes('.') || LOCAL_NAMES.test(host)) return 'local_host';
  return null;
}
