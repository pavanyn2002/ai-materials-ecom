// Configuration packages' pure rules (docs/design/adaptability.md §10.1, §14; R3-36): the
// `brand:config-package/1` file checked whole, what the scan refuses (secrets, personal data) and
// what it lets through, which settings travel, how an item compares with what is here (new,
// unchanged, changed, conflict), the field-level diff and the activation order.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ITEM_KINDS } from '../src/app';
import {
  activationOrder,
  changeOf,
  checksumOf,
  CONFIG_PACKAGE_FORMAT,
  defineItemKind,
  environmentSpecific,
  fieldDiff,
  isSecretField,
  namesStaff,
  packageRefusals,
  packageRefusalsOf,
  parsePackage,
  scanBody,
  settingCarriage,
  settingItemKey,
  settingKeyOf,
  textFindings,
  unmetRequirements,
  type ItemKind,
  type LocalState,
} from '../src/modules/customise';
import { brandSettings, defineSetting, int, type SettingDefinition } from '../src/modules/settings';

// A real ULID: the package scan knows a staff id by its Crockford letters (no I, L, O or U).
const STAFF = 'usr_01M4T000000000000000STAFF0';

const item = (kind: string, key: string, body: unknown, over: Record<string, unknown> = {}) => ({
  kind,
  key,
  revision: 1,
  body,
  checksum: checksumOf(body),
  requires: [],
  twoPerson: false,
  environmentSpecific: false,
  ...over,
});

const file = (items: unknown[], kinds = ['stage_template', 'setting']) =>
  JSON.stringify({
    format: CONFIG_PACKAGE_FORMAT,
    manifest: {
      packageId: 'cpk_01M4T00000000000000000000A',
      packageVersion: 7,
      producedAt: '2026-10-27T06:00:00.000Z',
      producedBy: STAFF,
      release: 'r3-36',
      environment: 'staging',
      kinds,
      includesEnvironment: false,
    },
    items,
  });

const commercial = defineSetting({
  key: 'automations.budget.runs_per_hour',
  type: int({ min: 1, max: 20_000 }),
  unit: 'count',
  default: 2_000,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'customise:manage',
  scopes: ['default'],
  public: false,
  group: 'Customise › Automations',
  label: 'Runs',
  help: 'Tests only.',
});
const statutory = { ...commercial, key: 'tax.gst.fees_rate_bps', kind: 'statutory' as const };
const dated = { ...commercial, key: 'pricing.fees.platform_bps', timing: 'dated' as const };
const brand = (key: string) => brandSettings.find((d) => d.key === key)!;

const NOTE = defineItemKind({
  kind: 'test_note',
  label: 'Note',
  help: 'Tests only.',
  schema: z.object({ text: z.string() }),
  permission: 'customise:manage',
  twoPerson: () => false,
  packaging: { refuse: (body) => (body.text.includes('forbidden') ? ['says forbidden'] : []) },
});
const HIDDEN = defineItemKind({
  kind: 'test_hidden',
  label: 'Hidden',
  help: 'Tests only.',
  schema: z.object({ text: z.string() }),
  permission: 'customise:manage',
  twoPerson: () => false,
  packaging: { exportable: false },
});
const STATUTE = defineItemKind({
  kind: 'test_statute',
  label: 'Statute',
  help: 'Tests only.',
  schema: z.object({ text: z.string() }),
  permission: 'customise:manage',
  statutory: true,
  twoPerson: () => true,
});
const kinds = new Map<string, ItemKind>(
  [...ITEM_KINDS, NOTE as ItemKind, HIDDEN as ItemKind, STATUTE as ItemKind].map((k) => [
    k.kind,
    k,
  ]),
);
const settings = new Map<string, SettingDefinition>(
  [commercial, statutory, dated, ...brandSettings].map((d) => [d.key, d as SettingDefinition]),
);
const lookup = { kind: (n: string) => kinds.get(n), setting: (k: string) => settings.get(k) };

describe('the package file (§10.1)', () => {
  it('reads a well-formed package', () => {
    const parsed = parsePackage(
      file([
        item('stage_template', 'default:project', { a: 1 }),
        item(
          'setting',
          'automations.budget.runs_per_hour@default',
          { value: 500 },
          { revision: 0 },
        ),
      ]),
    );
    expect(parsed.ok).toBe(true);
  });

  it('refuses what is not a package', () => {
    expect(parsePackage('not json')).toEqual({ ok: false, problems: ['the file is not JSON'] });
    const wrong = parsePackage(JSON.stringify({ format: 'suite:config-package/1' }));
    expect(wrong.ok).toBe(false);
  });

  it('refuses a wrong checksum, an item twice and a kind not in the manifest', () => {
    const tampered = item(
      'stage_template',
      'default:project',
      { a: 1 },
      { checksum: 'a'.repeat(64) },
    );
    const parsed = parsePackage(
      file([
        tampered,
        item('stage_template', 'default:quick_job', { b: 1 }),
        item('stage_template', 'default:quick_job', { b: 1 }),
        item('automation', 'leads.follow_up', { c: 1 }),
        item('setting', 'no-scope', { value: 1 }),
      ]),
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.problems).toEqual([
      'stage_template "default:project": its checksum is not its body\'s',
      'stage_template "default:quick_job": appears twice',
      'automation "leads.follow_up": its kind is not in the manifest',
      'setting "no-scope": a setting\'s key is <setting key>@<scope>',
    ]);
  });

  it('refuses nesting no definition needs and keys naming a prototype, before reading on', () => {
    // A body nested far deeper than any kind's: refused before the checksum or a schema reads it.
    const one = file([item('stage_template', 'default:project', { a: 1 })]);
    const deep = `${'['.repeat(1_000)}${']'.repeat(1_000)}`;
    const nested = parsePackage(one.replace('"body":{"a":1}', `"body":${deep}`));
    expect(nested).toEqual({ ok: false, problems: ['the file nests deeper than 64 levels'] });
    const polluted = one.replace('"body":{"a":1}', '"body":{"a":1,"__proto__":{"admin":true}}');
    expect(parsePackage(polluted)).toEqual({
      ok: false,
      problems: ['the file names a field __proto__'],
    });
  });

  it('keys a setting by key and scope', () => {
    expect(settingItemKey('a.b.c', 'state:29')).toBe('a.b.c@state:29');
    expect(settingKeyOf('a.b.c@state:29|category:x')).toEqual({
      key: 'a.b.c',
      scope: 'state:29|category:x',
    });
    expect(settingKeyOf('a.b.c')).toBeNull();
    expect(settingKeyOf('a.b.c@')).toBeNull();
  });
});

describe('the scan (A7)', () => {
  it('finds secrets by field name, but not names that refer to one', () => {
    expect(isSecretField('apiKey')).toBe(true);
    expect(isSecretField('client_secret')).toBe(true);
    expect(isSecretField('webhook-secret')).toBe(true);
    expect(isSecretField('secretRef')).toBe(false);
    expect(scanBody({ provider: { password: 'hunter2hunter2' } })).toEqual([
      { kind: 'secret', path: 'provider.password', what: 'a field named password' },
    ]);
    expect(scanBody({ token: null, secret: '' })).toEqual([]);
  });

  it('finds secrets by their shape', () => {
    const shapes = [
      'whsec_abcdefghijklmnopqrstuvwxyz012345',
      'rzp_live_ABCDEFGHIJ1234',
      'AKIAABCDEFGHIJKLMNOP',
      'https://user:pass@hooks.example.com/in',
      'https://hooks.example.com/in?token=abcdef123456',
      'Bearer abcdefghijklmnop1234',
      'Zq3Lx9P2mN8vB4cR7tY1wE6uI0oA5sDfGhJkLzXc',
      '-----BEGIN RSA PRIVATE KEY-----',
    ];
    for (const text of shapes) {
      expect(
        textFindings(text).some((f) => f.kind === 'secret'),
        text,
      ).toBe(true);
    }
  });

  it('finds personal data', () => {
    expect(textFindings('write to asha@example.com').map((f) => f.what)).toEqual([
      'an email address',
    ]);
    expect(textFindings('call +91 9876543210').map((f) => f.what)).toEqual(['a mobile number']);
    expect(textFindings('Aadhaar 2345 6789 0123').map((f) => f.what)).toEqual([
      'an Aadhaar number',
    ]);
    expect(textFindings('PAN ABCPE1234F').map((f) => f.what)).toEqual(['a person’s PAN']);
  });

  it('lets definitions’ ordinary text through', () => {
    for (const text of [
      'Inspection report',
      '56639584689af636',
      'a'.repeat(64),
      'cfi_01M4T0000000000000000000AB',
      'checklist.inspection.painting',
      'https://hooks.example.com/in',
      'Your quote of {amount} is ready',
      'ABCDE1234F',
    ]) {
      expect(textFindings(text), text).toEqual([]);
    }
  });

  it('finds secrets by a name’s ending, and not in flags', () => {
    for (const name of ['apiToken', 'x-api-key', 'smtpPassword', 'encryption_key']) {
      expect(isSecretField(name), name).toBe(true);
    }
    expect(isSecretField('tokenRef')).toBe(false);
    expect(scanBody({ requireToken: true, showPassword: false })).toEqual([]);
    expect(scanBody({ smtp: { authToken: 'abc' } })).toHaveLength(1);
  });

  it('finds secrets inside longer texts and addresses', () => {
    for (const text of [
      'https://ghp_abc@github.com/x',
      'https://:hunter22@hooks.example.com/in',
      'Basic dXNlcjpwYXNzd29yZA==',
      'https://x.io/a?client_secret=abcdefgh',
      'key: Zq3Lx9P2mN8vB4cR7tY1wE6uI0oA5sDfGhJkLzXc, then more',
    ]) {
      expect(
        textFindings(text).some((f) => f.kind === 'secret'),
        text,
      ).toBe(true);
    }
    expect(textFindings('Basic plan for 2026')).toEqual([]);
  });

  it('finds personal data written as a number, spaced, in base64 or as a field name', () => {
    expect(textFindings('call 98765 43210').map((f) => f.what)).toEqual(['a mobile number']);
    expect(scanBody({ value: 9876543210 })).toEqual([
      { kind: 'personal data', path: 'value', what: 'a mobile number' },
    ]);
    expect(scanBody({ max: 9999999999, budget: 6000000000 })).toEqual([]);
    expect(textFindings('YXNoYUBleGFtcGxlLmNvbQ==').map((f) => f.what)).toEqual([
      'an email address, in base64',
    ]);
    // The name is the finding: it never appears in the path.
    expect(scanBody({ contacts: { 'asha@example.com': 'x' } })).toEqual([
      { kind: 'personal data', path: 'contacts.[key]', what: 'an email address' },
    ]);
  });

  it('refuses what is nested too deep to read rather than passing it', () => {
    let deep: unknown = 'asha@example.com';
    for (let i = 0; i < 70; i++) deep = { a: deep };
    expect(scanBody(deep).map((f) => f.what)).toEqual(['a value nested too deep to read']);
  });

  it('reads a translation pack’s keys as data', () => {
    const pack = { messages: { password: 'पासवर्ड', token: 'टोकन' } };
    expect(scanBody(pack)).toHaveLength(2);
    expect(scanBody(pack, { keysAreData: true })).toEqual([]);
    expect(scanBody({ 'asha@example.com': 'x' }, { keysAreData: true })).toHaveLength(1);
  });

  it('knows staff named by id', () => {
    expect(namesStaff({ to: [{ kind: 'staff', userIds: [STAFF] }] })).toBe(true);
    expect(namesStaff({ to: [{ kind: 'list', list: 'finance' }] })).toBe(false);
  });
});

describe('which settings travel (§10.1, A8)', () => {
  it('carries immediate commercial and brand settings', () => {
    expect(settingCarriage(commercial)).toEqual({ carried: true });
    expect(settingCarriage(brand('brand.names.product'))).toEqual({ carried: true });
  });

  it('never carries statutory values, the legal entity or a named person', () => {
    expect(settingCarriage(statutory)).toMatchObject({ carried: false, refusal: 'statutory' });
    expect(settingCarriage(brand('brand.legal.gstin'))).toMatchObject({ refusal: 'statutory' });
    expect(settingCarriage(brand('brand.grievance_officer.email'))).toMatchObject({
      refusal: 'personal data',
    });
    // TC-01 (consumer-protection-2026.md CP10): a self-audit certificate names its signatory.
    expect(
      settingCarriage({ ...commercial, key: 'compliance.dark_patterns.certificates' }),
    ).toMatchObject({ carried: false, refusal: 'personal data' });
    expect(
      settingCarriage({ ...commercial, key: 'compliance.dark_patterns.renew_months' }),
    ).toEqual({ carried: true });
  });

  it('leaves out the deployment’s own contacts and dated values without refusing', () => {
    expect(settingCarriage(brand('brand.email.from_address'))).toMatchObject({
      carried: false,
      refusal: null,
    });
    expect(settingCarriage(brand('brand.support.phone'))).toMatchObject({ refusal: null });
    expect(settingCarriage(dated)).toMatchObject({ carried: false, refusal: null });
  });

  it('leaves out the webhook hosts allowed, this deployment’s own, without refusing', () => {
    const hosts = { ...commercial, key: 'automations.webhooks.allowed_hosts' };
    expect(settingCarriage(hosts)).toEqual({
      carried: false,
      refusal: null,
      reason: 'the hosts webhooks may call are this deployment’s own',
    });
  });
});

describe('refusing a whole package (A7, A8)', () => {
  it('refuses a secret, personal data, statutory values and kinds never carried', () => {
    const refusals = packageRefusals(
      [
        { kind: 'webhook_endpoint', key: 'crm', body: { name: 'CRM', url: 'https://a:b@x.io/in' } },
        { kind: 'setting', key: 'tax.gst.fees_rate_bps@default', body: { value: 1800 } },
        { kind: 'setting', key: 'brand.grievance_officer.name@default', body: { value: 'A' } },
        { kind: 'test_statute', key: 'x', body: { text: 'y' } },
        { kind: 'test_hidden', key: 'x', body: { text: 'y' } },
        { kind: 'test_note', key: 'x', body: { text: 'forbidden' } },
        { kind: 'test_note', key: 'y', body: { text: 'mail asha@example.com' } },
      ],
      lookup,
    );
    expect(refusals).toEqual([
      'webhook_endpoint "crm" at url: secret: credentials in an address',
      'setting "tax.gst.fees_rate_bps@default": statutory: statutory values travel by rule packs',
      'setting "brand.grievance_officer.name@default": personal data: the grievance officer is a named person',
      'test_statute "x": statutory: statutory structure travels by rule packs',
      'test_hidden "x": this kind is never carried',
      'test_note "x": says forbidden',
      'test_note "y" at text: personal data: an email address',
    ]);
  });

  it('gives each refusal its item, code and path, never a value or a key that is one', () => {
    expect(
      packageRefusalsOf(
        [
          { kind: 'test_note', key: 'x', body: { text: 'ok', note: { 'asha@example.com': 1 } } },
          { kind: 'test_note', key: 'asha@example.com', body: { text: 'ok' } },
          { kind: 'test_hidden', key: 'h', body: { text: 'y' } },
        ],
        lookup,
        { producedBy: 'asha@example.com', release: 'r3-36', environment: 'staging' },
      ),
    ).toEqual([
      {
        kind: 'manifest',
        key: '',
        code: 'personal data',
        path: 'producedBy',
        text: 'manifest at producedBy: personal data: an email address',
      },
      {
        kind: 'test_note',
        key: 'x',
        code: 'personal data',
        path: 'note.[key]',
        text: 'test_note "x" at note.[key]: personal data: an email address',
      },
      {
        kind: 'test_note',
        key: '[key]',
        code: 'personal data',
        path: '',
        text: 'test_note "[key]": personal data: its key holds an email address',
      },
      {
        kind: 'test_hidden',
        key: 'h',
        code: 'never carried',
        path: '',
        text: 'test_hidden "h": this kind is never carried',
      },
    ]);
  });

  it('lets an ordinary package through', () => {
    expect(
      packageRefusals(
        [
          { kind: 'test_note', key: 'x', body: { text: 'Site visit within two days' } },
          { kind: 'setting', key: 'automations.budget.runs_per_hour@default', body: { value: 5 } },
        ],
        lookup,
      ),
    ).toEqual([]);
  });

  it('marks webhook endpoints and rules naming staff environment-specific', () => {
    const endpoint = kinds.get('webhook_endpoint');
    expect(environmentSpecific(endpoint, { name: 'CRM', url: 'https://x.io/in' })).toBe(true);
    expect(environmentSpecific(kinds.get('test_note'), { text: STAFF })).toBe(true);
    expect(environmentSpecific(kinds.get('test_note'), { text: 'plain' })).toBe(false);
  });
});

describe('comparing with what is here (§10.1, §13)', () => {
  const inForce = (over: Partial<NonNullable<LocalState['inForce']>> = {}) => ({
    id: 'cfi_1',
    revision: 2,
    checksum: 'b'.repeat(64),
    body: {},
    createdBy: STAFF,
    packageId: null,
    ...over,
  });
  const draft = { id: 'cfi_2', createdBy: STAFF, packageId: null };

  it('is new when nothing is here, unchanged when the same is', () => {
    expect(changeOf('a'.repeat(64), { inForce: null, drafts: [] }).change).toBe('new');
    expect(changeOf('b'.repeat(64), { inForce: inForce(), drafts: [] }).change).toBe('unchanged');
  });

  it('is a change over what an import or a seed put here', () => {
    const imported = { inForce: inForce({ packageId: 'cpi_1' }), drafts: [] };
    expect(changeOf('a'.repeat(64), imported).change).toBe('changed');
    const seeded = { inForce: inForce({ createdBy: 'system' }), drafts: [] };
    expect(changeOf('a'.repeat(64), seeded).change).toBe('changed');
  });

  it('is a conflict over a change made here, or a draft waiting here', () => {
    expect(changeOf('a'.repeat(64), { inForce: inForce(), drafts: [] })).toEqual({
      change: 'conflict',
      reason: 'what is in force here was changed here',
    });
    expect(changeOf('a'.repeat(64), { inForce: null, drafts: [draft] }).change).toBe('conflict');
    const imported = { inForce: inForce({ packageId: 'cpi_1' }), drafts: [draft] };
    expect(changeOf('a'.repeat(64), imported).change).toBe('conflict');
  });

  it('diffs field by field', () => {
    const before = { name: 'A', stages: [{ code: 'x', sla: 4 }], old: true };
    const after = { name: 'B', stages: [{ code: 'x', sla: 8 }, { code: 'y' }], added: 1 };
    expect(fieldDiff(before, after)).toEqual({
      changes: [
        { path: 'added', after: 1 },
        { path: 'name', before: 'A', after: 'B' },
        { path: 'old', before: true },
        { path: 'stages[0].sla', before: 4, after: 8 },
        { path: 'stages[1]', after: { code: 'y' } },
      ],
      truncated: false,
    });
    expect(fieldDiff(null, { a: 1 })).toEqual({
      changes: [{ path: '', after: { a: 1 } }],
      truncated: false,
    });
    expect(fieldDiff({ a: [1, 2, 3] }, { a: [4, 5, 6] }, 2).truncated).toBe(true);
  });

  it('activates what an item names first', () => {
    const rule = {
      kind: 'automation',
      key: 'r',
      requires: [{ kind: 'webhook_endpoint', key: 'e' }],
    };
    const endpoint = { kind: 'webhook_endpoint', key: 'e', requires: [] };
    const field = { kind: 'custom_field', key: 'f', requires: [] };
    expect(activationOrder([rule, field, endpoint])).toEqual([endpoint, rule, field]);
    const a = { kind: 'k', key: 'a', requires: [{ kind: 'k', key: 'b' }] };
    const b = { kind: 'k', key: 'b', requires: [{ kind: 'k', key: 'a' }] };
    expect(activationOrder([a, b])).toHaveLength(2);
  });

  it('names what is neither here nor activated with it', () => {
    const requires = [
      { kind: 'custom_field', key: 'leads.a' },
      { kind: 'custom_field', key: 'leads.b' },
      { kind: 'webhook_endpoint', key: 'e' },
    ];
    const here = (d: { key: string }) => d.key === 'leads.a';
    expect(unmetRequirements(requires, here, new Set(['custom_field\u0000leads.b']))).toEqual([
      { kind: 'webhook_endpoint', key: 'e' },
    ]);
  });
});
