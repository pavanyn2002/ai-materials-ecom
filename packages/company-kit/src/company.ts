// company.json's checks (FE-10, docs/design/company-kit.md §4.5): the cities the company starts
// in and the service lines it offers. Neither is a configuration item: `kit:apply` creates them
// through Ops' own routes, cities as planned (launching one is a second step, refused until the
// legal identity is in force for its state), service lines as the console makes them.
import { CITY_PATTERN, CITY_SLUG } from '@platform/contracts/cities';
import { RESERVED_SLUGS } from '@platform/contracts/content';
import { gstStateList, PLACE_KINDS } from '@platform/contracts/gst-states';
import { partOn, type Edition } from '@platform/kernel';
import { z } from 'zod';
import { error, warning, type Finding } from './findings';
import { KIT_FILES } from './layout';

const FILE = KIT_FILES.company;

/** A PIN-code prefix: 3 to 6 digits, not starting with 0 (as the city registry keeps them). */
const PREFIX = /^[1-9]\d{2,5}$/;
/** A service line's and a trade's code (the catalogue's and the network's rules). */
const CODE = /^[a-z][a-z0-9_]{1,39}$/;
/** A SAC code under heading 99. */
const SAC = /^99\d{4}$/;

const City = z.strictObject({
  slug: z.string().regex(CITY_SLUG, 'lowercase words joined by hyphens'),
  name: z.string().regex(new RegExp(CITY_PATTERN), 'a city name'),
  stateCode: z.string().regex(/^\d{2}$/, 'a two-digit GST state code, e.g. 29'),
  pincodePrefixes: z
    .array(z.string().regex(PREFIX, '3 to 6 digits, not starting with 0'))
    .min(1)
    .max(50),
  aliases: z
    .array(z.string().regex(new RegExp(CITY_PATTERN), 'a city name'))
    .max(10)
    .optional(),
});
export type KitCity = z.output<typeof City>;

const ServiceLine = z.strictObject({
  code: z.string().regex(CODE, 'lowercase snake_case'),
  name: z.string().trim().min(2).max(80),
  trade: z.string().regex(CODE, 'a trade code'),
  sacCode: z.string().regex(SAC, 'a SAC code (99xxxx)'),
  description: z.string().trim().max(2000).optional(),
});
export type KitServiceLine = z.output<typeof ServiceLine>;

export const CompanyFile = z.strictObject({
  cities: z.array(City).max(200),
  serviceLines: z.array(ServiceLine).max(500),
});
export type CompanyFile = z.output<typeof CompanyFile>;

export interface CompanyCheck {
  company: CompanyFile | null;
  findings: Finding[];
}

const duplicates = (values: readonly string[]): string[] =>
  [...new Set(values.filter((v, i) => values.indexOf(v) !== i))].sort();

/** One prefix inside another (e.g. 560 and 5600): the registry refuses it within a city. */
function overlapping(prefixes: readonly string[]): string[] {
  return prefixes.filter((p) => prefixes.some((q) => q !== p && p.startsWith(q)));
}

function cityFindings(city: KitCity, gstinState: string | null): Finding[] {
  const where = `cities.${city.slug}`;
  const findings: Finding[] = [];
  if ((RESERVED_SLUGS as readonly string[]).includes(city.slug)) {
    findings.push(error(FILE, `${where}.slug: the site already uses this address`));
  }
  if (!gstStateList().inUse(city.stateCode, PLACE_KINDS)) {
    findings.push(error(FILE, `${where}.stateCode: ${city.stateCode} is not a state in use`));
  } else if (gstinState !== null && city.stateCode !== gstinState) {
    findings.push(
      warning(
        FILE,
        `${where}: launching it needs a GSTIN registered in state ${city.stateCode}; brand.json's is ${gstinState}`,
      ),
    );
  }
  const inside = overlapping(city.pincodePrefixes);
  if (inside.length > 0) {
    findings.push(
      error(FILE, `${where}.pincodePrefixes: inside another prefix: ${inside.join(', ')}`),
    );
  }
  return findings;
}

/**
 * What stops company.json being created through Ops' routes. `gstinState` is the legal identity's
 * state (the GSTIN's first two digits), when brand.json has one.
 */
export function checkCompany(
  raw: unknown,
  edition: Edition | null,
  gstinState: string | null,
): CompanyCheck {
  const parsed = CompanyFile.safeParse(raw);
  if (!parsed.success) {
    return {
      company: null,
      findings: parsed.error.issues.map((issue) =>
        error(FILE, `${issue.path.join('.') || '(the file)'}: ${issue.message}`),
      ),
    };
  }
  const company = parsed.data;
  const findings: Finding[] = company.cities.flatMap((c) => cityFindings(c, gstinState));
  const twiceSlugs = duplicates(company.cities.map((c) => c.slug));
  if (twiceSlugs.length > 0)
    findings.push(error(FILE, `cities: named twice: ${twiceSlugs.join(', ')}`));
  const twiceCodes = duplicates(company.serviceLines.map((s) => s.code));
  if (twiceCodes.length > 0) {
    findings.push(error(FILE, `serviceLines: named twice: ${twiceCodes.join(', ')}`));
  }
  if (company.serviceLines.length > 0 && edition && !partOn(edition, 'catalogue.services')) {
    findings.push(
      error(
        FILE,
        `serviceLines: the ${edition} edition has no service lines; leave the list empty`,
      ),
    );
  }
  return { company, findings };
}
