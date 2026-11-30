// The shipped business defaults as configuration (TF-10; PRODUCT_PLAN.md §3.2,
// docs/compliance-checklist.md). Two files carry them, each imported as drafts and activated by a
// second person:
// - config-packages/default-choices.json, a `brand:config-package/1` of commercial settings:
//   vendors' replies to reviews on (Q13), the licences each service line requires (TC-06), and
//   the other choices pinned at their shipped values;
// - rule-packs/IN/IN-DEFAULTS-FY2026-27.json, a rule pack (statutory values never travel in a
//   configuration package, A8): Q-G2's TDS head under the Income-tax Act 2025, CA to confirm.
// Here the files are checked as the register would read them; default-choices.test.ts imports them.
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { ITEM_KINDS, SETTING_DEFINITIONS } from '../src/app';
import { MATERIALS, PROJECTS } from '../src/editions/load';
import {
  checksumOf,
  packageRefusalsOf,
  parsePackage,
  settingCarriage,
  type ConfigPackage,
  type ItemKind,
} from '../src/modules/customise';
import { taxCases } from '../src/modules/pricing';
import {
  diffPack,
  needsTwo,
  overlayReader,
  parsePack,
  planActivation,
  plannedAsActive,
  runCases,
  sameValue,
  scopeProblems,
  uncheckedKeys,
  valueCase,
  valueProblems,
  type ActiveRow,
  type SettingDefinition,
} from '../src/modules/settings';
import { seededRows } from './seeded-rows';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const PACKAGE = read('config-packages/default-choices.json');
const RULE_PACK = read('rule-packs/IN/IN-DEFAULTS-FY2026-27.json');

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d: SettingDefinition) => [d.key, d]),
);
const kinds = new Map<string, ItemKind>(ITEM_KINDS.map((k) => [k.kind, k]));
const lookup = { kind: (n: string) => kinds.get(n), setting: (k: string) => REGISTRY.get(k) };
const parsed = parsePackage(PACKAGE);
const PKG = (parsed.ok ? parsed.pkg : null) as ConfigPackage;

/**
 * The owner's answers (§3.2, 2026-10-31): replies on; every other choice at its safe default.
 * TC-01 (consumer-protection-2026.md CP1): a vendor's or seller's own customer care required.
 */
const CHOICES: Record<string, unknown> = {
  'reviews.replies.enabled': true,
  'projects.reviews.reminder_days': 7,
  'comms.inbox.shown_days': 180,
  'projects.changes.absorb': 'proportional',
  'projects.leads.ops_start': true,
  'projects.leads.lost_on_cancel': true,
  'payments.bank_transfer.min_paise': 10_000_000,
  'network.disclosure.require_care_contact': true,
  // TC-06 (service-licences.md SL2): what each service line requires of its vendors; lawyer to
  // confirm.
  'network.licences.required@service:property_sale': ['rera_agent'],
  'network.licences.required@service:facility_management': ['psara', 'insurance'],
  'network.licences.required@service:residential_construction': ['contractor_licence', 'insurance'],
  'network.licences.required@service:commercial_construction': ['contractor_licence', 'insurance'],
  'network.licences.required@service:property_development': ['contractor_licence', 'insurance'],
  'network.licences.required@service:solar_services': ['electrical_licence'],
  'network.licences.required@service:home_automation': ['electrical_licence'],
};

/**
 * The answers this tree ships: all of them in Combined; a product's tree drops those naming the
 * other product's settings from the package (scripts/product-manifest.json `packageItems`).
 */
const ANSWERS = Object.fromEntries(
  Object.entries(CHOICES).filter(
    ([item]) => DEFAULT_EDITION === 'combined' || REGISTRY.has(item.split('@')[0] as string),
  ),
);

/** An item's setting key and scope (`<key>@<scope>`). */
const keyOf = (itemKey: string) => {
  const [key, scope] = itemKey.split('@') as [string, string];
  return { key, scope };
};

describe('the choices package (config-packages/default-choices.json)', () => {
  // Where the packaging manifest is (the repository, not a product's tree): each product's cut
  // drops exactly the items naming the other product's settings.
  const MANIFEST = new URL('../../../scripts/product-manifest.json', import.meta.url);
  it.runIf(existsSync(MANIFEST) && MATERIALS.builder && PROJECTS.builder)(
    'names, for each product’s cut, the items of the other product’s settings',
    () => {
      const keysOf = (settings: Record<string, readonly { key: string }[]> | undefined) =>
        new Set(Object.values(settings ?? {}).flatMap((list) => list.map((d) => d.key)));
      const owned = {
        materials: keysOf(MATERIALS.builder?.registry.settings),
        projects: keysOf(PROJECTS.builder?.registry.settings),
      };
      const cuts = (
        JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
          cuts: Record<string, { packageItems?: { file: string; keys: string[] }[] }>;
        }
      ).cuts;
      for (const [product, other] of [
        ['materials', 'projects'],
        ['projects', 'materials'],
      ] as const) {
        const dropped = (cuts[product]?.packageItems ?? [])
          .filter((p) => p.file === 'config-packages/default-choices.json')
          .flatMap((p) => p.keys);
        const ofOther = PKG.items.map((i) => i.key).filter((k) => owned[other].has(keyOf(k).key));
        expect(dropped.sort(), product).toEqual(ofOther.sort());
      }
    },
  );

  it('is a well-formed package of settings, each checksum its body’s', () => {
    expect(parsed.ok ? [] : parsed.problems).toEqual([]);
    expect(PKG.manifest.kinds).toEqual(['setting']);
    expect(PKG.manifest.includesEnvironment).toBe(false);
    for (const item of PKG.items) {
      expect(item.checksum, item.key).toBe(checksumOf(item.body));
      expect([item.kind, item.revision, item.environmentSpecific], item.key).toEqual([
        'setting',
        0,
        false,
      ]);
    }
  });

  it('holds nothing a package may never carry: no statutory, dated or personal value', () => {
    expect(packageRefusalsOf(PKG.items, lookup, PKG.manifest)).toEqual([]);
  });

  it('holds the owner’s answers, each a value its setting takes, with its two-person rule', () => {
    const values = Object.fromEntries(
      PKG.items.map((i) => [i.key.replace(/@default$/, ''), (i.body as { value: unknown }).value]),
    );
    expect(values).toEqual(ANSWERS);
    for (const item of PKG.items) {
      const { key, scope } = keyOf(item.key);
      const definition = REGISTRY.get(key)!;
      expect(definition, item.key).toBeDefined();
      expect(scopeProblems(definition, scope), item.key).toEqual([]);
      expect(settingCarriage(definition), item.key).toEqual({ carried: true });
      expect(valueProblems(definition, (item.body as { value: unknown }).value), item.key).toEqual(
        [],
      );
      expect(item.twoPerson, item.key).toBe(needsTwo(definition));
    }
    // Only replies, the care contact and the licences differ from what ships: the rest pins the
    // safe defaults so a later release's default never changes a shipped choice unseen.
    const differ = Object.entries(ANSWERS)
      .filter(([item, value]) => !sameValue(REGISTRY.get(keyOf(item).key)!.default, value))
      .map(([item]) => item);
    expect(differ).toEqual([
      'reviews.replies.enabled',
      'network.disclosure.require_care_contact',
      ...Object.keys(ANSWERS).filter((item) => item.startsWith('network.licences.required@')),
    ]);
  });
});

describe('the TDS rule pack (rule-packs/IN/IN-DEFAULTS-FY2026-27.json, Q-G2)', () => {
  /** The statutory rows the migrations seed, the 1961 Act's mapping before 1 April 2026 (TC-02). */
  const SEEDED: ActiveRow[] = seededRows();
  const rowsOf = (key: string) => SEEDED.filter((r) => r.key === key);
  const NOW = new Date('2026-11-02T06:00:00Z');
  const runners = [valueCase(REGISTRY), taxCases];

  it('reads as a pack of statutory rows, each cited and marked for the CA', () => {
    const file = parsePack(RULE_PACK, REGISTRY);
    expect(file.pack).toBe('IN-DEFAULTS-FY2026-27');
    expect(file.rows.map((r) => [r.key, r.scope, r.value])).toEqual([
      ['tax.tds.ecommerce.rate_bps', 'default', 10],
      ['tax.tds.ecommerce.no_pan_rate_bps', 'default', 500],
      ['tax.tds.ecommerce.exemption_ceiling_paise', 'default', 50_000_000],
      ['tax.tds.ecommerce.section_label', 'default', 's.393(1) Table Sl. 8(v) (ex 194-O)'],
      ['tax.withholding.act', 'head:ECOM_TDS', 'Income-tax Act, 2025'],
      ['tax.tds.ecommerce.return_form_label', 'default', 'Form 140'],
      ['tax.tds.ecommerce.certificate_form_label', 'default', 'Form 131'],
    ]);
    for (const row of file.rows) {
      expect(row.citation, row.key).toMatch(/Income-tax Act 2025/);
      expect(row.citation, row.key).toMatch(/CA to confirm\.$/);
    }
  });

  it('computes 0.1%, 5% without PAN and nothing within ₹5 lakh for an individual, reading each key', () => {
    const file = parsePack(RULE_PACK, REGISTRY);
    const manifest = diffPack(
      file,
      file.rows.map((_, i) => `cfv_defaults_${i}`),
      rowsOf,
      NOW,
    );
    const accepted = manifest.rows.map((r) => ({ ...r, decision: 'accept' as const }));
    const plan = planActivation(accepted, rowsOf, NOW);
    const results = runCases(
      file.cases,
      overlayReader(REGISTRY, rowsOf, plannedAsActive(plan.add)),
      runners,
    );
    expect(results.filter((r) => !r.pass)).toEqual([]);
    expect(results.map((r) => r.name)).toEqual([
      "The 2025 Act's section on statements in 2026-27",
      'The head is deducted under the 2025 Act',
      'TDS is filed in Form 140',
      'The certificate is Form 131',
      '0.1% on a vendor with PAN',
      '5% without PAN',
      'An individual within ₹5 lakh this year pays no TDS',
      'An individual past ₹5 lakh this year pays 0.1%',
    ]);
    expect(uncheckedKeys(plan.add, results)).toEqual([]);
  });

  it('names the 2025 Act as shipped (TC-02); a later dated row switches back to the 1961 Act', () => {
    const file = parsePack(RULE_PACK, REGISTRY);
    const labels = file.cases.slice(0, 4);
    // The registry's defaults are what migration 0159 seeds from 1 April 2026.
    const shipped = runCases(labels, overlayReader(REGISTRY, rowsOf, []), runners);
    expect(shipped.filter((r) => !r.pass)).toEqual([]);
    const back = (key: string, value: string, scope = 'default'): ActiveRow => ({
      id: `cfv_back_${key}`,
      key,
      scope,
      value,
      validFrom: new Date('2027-01-01T00:00:00+05:30'),
    });
    const switchedBack = overlayReader(REGISTRY, rowsOf, [
      back('tax.tds.ecommerce.section_label', '194-O'),
      back('tax.withholding.act', 'Income-tax Act, 1961', 'head:ECOM_TDS'),
      back('tax.tds.ecommerce.return_form_label', 'Form 26Q'),
      back('tax.tds.ecommerce.certificate_form_label', 'Form 16A'),
    ]);
    expect(runCases(labels, switchedBack, runners).map((r) => r.problems)).toEqual([
      ['value: expected "s.393(1) Table Sl. 8(v) (ex 194-O)", got "194-O"'],
      ['value: expected "Income-tax Act, 2025", got "Income-tax Act, 1961"'],
      ['value: expected "Form 140", got "Form 26Q"'],
      ['value: expected "Form 131", got "Form 16A"'],
    ]);
  });
});
