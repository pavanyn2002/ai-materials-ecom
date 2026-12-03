// The legal identity's own checks (FE-10, docs/design/company-kit.md §4.2), beyond the formats
// `@brand/config` holds: the GSTIN's state and check character, the PAN it carries, and whether the
// identity is still the shipped placeholder. Printed on every invoice, so a mistake here is costly.
import type { BrandConfig } from '@brand/config';
import { gstStateList } from '@platform/contracts/gst-states';

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The check character of a GSTIN's first fourteen characters (GSTN's mod-36 scheme). */
export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_CHARS.indexOf(first14[i] ?? '');
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] ?? '';
}

/**
 * The shipped placeholder's identifiers: a kit still holding one has not been filled in. Matched by
 * value, not by name, so the kit never writes the placeholder's product name.
 */
export const PLACEHOLDER_IDENTIFIERS: readonly string[] = [
  '29AAACA0000A1ZU',
  'AAACA0000A',
  'U62099KA2026PTC000001',
  '+918000000000',
];

/** Hosts reserved for examples and tests (RFC 2606, RFC 6761): never a real deployment's. */
const RESERVED_HOST = /(^|\.)(example\.(com|net|org)|example|test|invalid)$/i;

export const isReservedHost = (host: string): boolean => RESERVED_HOST.test(host.toLowerCase());

/** The host of an e-mail address or a URL; null when it has none. */
export function hostOf(value: string): string | null {
  const at = value.lastIndexOf('@');
  if (at >= 0) return value.slice(at + 1);
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

/** Why the legal identity cannot be printed on an invoice; empty when it can. */
export function legalProblems(legal: BrandConfig['legal']): string[] {
  const problems: string[] = [];
  const { gstin, pan } = legal;
  if (!gstStateList().inUse(gstin.slice(0, 2))) {
    problems.push(`legal.gstin: ${gstin.slice(0, 2)} is not a GST state code in use`);
  }
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin[14]) {
    problems.push('legal.gstin: the last character is not its check character; is it mistyped?');
  }
  if (pan !== gstin.slice(2, 12)) {
    problems.push(`legal.pan: the GSTIN carries the PAN ${gstin.slice(2, 12)}, not ${pan}`);
  }
  return problems;
}

/** Every value of the brand that is still one of the placeholder's, by its path. */
export function placeholderPaths(brand: BrandConfig): string[] {
  const contacts: [string, string][] = [
    ['legal.gstin', brand.legal.gstin],
    ['legal.pan', brand.legal.pan],
    ['legal.cin', brand.legal.cin],
    ['support.phone', brand.support.phone],
    ['support.grievanceOfficer.phone', brand.support.grievanceOfficer.phone],
  ];
  const identifiers = contacts
    .filter(([, value]) => PLACEHOLDER_IDENTIFIERS.includes(value))
    .map(([path]) => path);
  const addresses: [string, string][] = [
    ['email.fromAddress', brand.email.fromAddress],
    ['email.supportAddress', brand.email.supportAddress],
    ['support.grievanceOfficer.email', brand.support.grievanceOfficer.email],
    ...(['staging', 'production'] as const).flatMap((env) =>
      Object.entries(brand.domains[env]).map(([app, url]): [string, string] => [
        `domains.${env}.${app}`,
        url,
      ]),
    ),
  ];
  const reserved = addresses
    .filter(([, value]) => {
      const host = hostOf(value);
      return host !== null && isReservedHost(host);
    })
    .map(([path]) => path);
  return [...identifiers, ...collapseDomains(reserved)];
}

/** `domains.<env>.*` for an environment whose every address is listed, so the line stays short. */
function collapseDomains(paths: readonly string[]): string[] {
  const whole = (['staging', 'production'] as const).filter(
    (env) => paths.filter((p) => p.startsWith(`domains.${env}.`)).length === APPS_SERVED,
  );
  return [
    ...paths.filter((p) => !whole.some((env) => p.startsWith(`domains.${env}.`))),
    ...whole.map((env) => `domains.${env}.*`),
  ];
}

/** Each environment's addresses: web, pro, seller, ops, api, assets. */
const APPS_SERVED = 6;
