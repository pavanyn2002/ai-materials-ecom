// Custom fields' pure rules (docs/design/adaptability.md §6.1, D-ADAPT-3, D-ADAPT-9; R3-24): the
// definition's schema and two-person rule, what a key and a record type allow, each type's
// values, stripping and write planning, and the index names and expressions filters share.
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { CUSTOM_RECORDS } from '../src/custom-records';
import {
  auditValue,
  CustomFieldBody,
  customFieldKind,
  eventValue,
  expressionText,
  fieldNeedsTwo,
  INDEX_RETRY_MAX_MS,
  INDEX_RETRY_MS,
  indexAction,
  indexName,
  indexRetryMs,
  isMoneyOrTaxTable,
  keyParts,
  planWrite,
  recordTypeProblems,
  valueProblem,
  visibleValues,
  type FieldDef,
  type ItemContext,
} from '../src/modules/customise';

const body = (over: Record<string, unknown> = {}) =>
  CustomFieldBody.parse({
    label: 'Field',
    type: 'text',
    personalData: 'none',
    staffRead: ['projects:read'],
    staffWrite: ['projects:manage'],
    ...over,
  });
const def = (field: string, over: Record<string, unknown> = {}): FieldDef => ({
  key: `projects.${field}`,
  field,
  itemId: `cfi_${field}`,
  revision: 1,
  body: body(over),
});
const KIND = customFieldKind(CUSTOM_RECORDS);
/**
 * A register holding `bodies` by key, validating `key`; `previous` is the newest body ever
 * activated for it (by default the one in force).
 */
const ctx = (
  key: string,
  bodies: Record<string, unknown> = {},
  previous: unknown = bodies[key] ?? null,
): ItemContext => ({
  now: new Date('2026-10-26T06:30:00Z'),
  key,
  inForce: (_kind, k) => bodies[k] ?? null,
  keysInForce: () => Object.keys(bodies),
  previous,
});
const TYPE_KEPT =
  'a field’s type does not change, even after it is retired: delete it (its values are purged) or add a field under a new name';
const SOLAR = { serviceCode: 'solar', state: 'requested' };

describe('the definition', () => {
  it('requires a personal-data tag and fits validation to the type', () => {
    expect(
      CustomFieldBody.safeParse({ label: 'x', type: 'text', staffRead: ['projects:read'] }).success,
    ).toBe(false);
    expect(CustomFieldBody.safeParse({ ...body(), staffRead: ['no:such'] }).success).toBe(false);
    expect(CustomFieldBody.safeParse({ ...body(), type: 'select' }).success).toBe(false);
    expect(
      CustomFieldBody.safeParse({ ...body(), validation: { min: 1 } }).success,
      'min on text',
    ).toBe(false);
    expect(
      CustomFieldBody.safeParse({ ...body(), validation: { pattern: '^(a+)+$' } }).success,
      'an unvetted pattern',
    ).toBe(false);
    expect(
      CustomFieldBody.safeParse({ ...body(), type: 'long_text', filterable: true }).success,
    ).toBe(false);
    expect(body()).toMatchObject({
      audiences: { customer: 'none', vendor: 'none' },
      serviceCodes: [],
      filterable: false,
      deleted: false,
    });
  });

  it('needs two people for sensitive, exposed, shown-direct, deleted and lowered fields', () => {
    expect(fieldNeedsTwo(body(), null)).toBe(false);
    expect(fieldNeedsTwo(body({ personalData: 'direct' }), null)).toBe(false);
    expect(fieldNeedsTwo(body({ personalData: 'sensitive' }), null)).toBe(true);
    expect(fieldNeedsTwo(body({ exposeInEvents: true }), null)).toBe(true);
    expect(
      fieldNeedsTwo(body({ personalData: 'direct', audiences: { vendor: 'read' } }), null),
    ).toBe(true);
    expect(fieldNeedsTwo(body({ audiences: { customer: 'write' } }), null)).toBe(false);
    expect(fieldNeedsTwo(body({ deleted: true }), body())).toBe(true);
    expect(fieldNeedsTwo(body(), body({ personalData: 'direct' }))).toBe(true);
  });

  it('refuses money and tax records, unknown ones, and what the record type lacks', () => {
    expect(isMoneyOrTaxTable('invoices')).toBe(true);
    expect(isMoneyOrTaxTable('pos_bills')).toBe(true);
    expect(isMoneyOrTaxTable('project_milestones')).toBe(true);
    expect(isMoneyOrTaxTable('tax_rates')).toBe(true);
    for (const r of CUSTOM_RECORDS) expect(isMoneyOrTaxTable(r.name), r.name).toBe(false);
    expect(recordTypeProblems(CUSTOM_RECORDS)).toEqual([]);
    expect(KIND.validate!(body(), ctx('invoices.note'))).toEqual([
      'custom fields are never on money or tax records (invoices)',
    ]);
    expect(KIND.validate!(body(), ctx('rooms.note'))).toEqual([
      'rooms does not take custom fields',
    ]);
    expect(KIND.validate!(body({ audiences: { customer: 'read' } }), ctx('crm_leads.f1'))).toEqual([
      'crm_leads has no customer to show a field to',
    ]);
    expect(KIND.validate!(body({ requiredWhen: ['paid'] }), ctx('projects.f1'))).toEqual([
      'projects has no state paid',
    ]);
    expect(KIND.validate!(body({ serviceCodes: ['solar'] }), ctx('support_tickets.f1'))).toEqual([
      'support_tickets has no service to scope a field to',
    ]);
    expect(keyParts('projects.plot_area')).toEqual({ recordType: 'projects', field: 'plot_area' });
    expect(keyParts('projects')).toBeNull();
  });

  it('keeps to ten filterable fields a record type and never changes a field’s type', () => {
    const others = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [`projects.f${i}`, body({ filterable: true })]),
    );
    expect(KIND.validate!(body({ filterable: true }), ctx('projects.new', others))).toEqual([
      'projects has 10 filterable fields already',
    ]);
    // One already filterable is counted as it was, so boot never disables the ten.
    expect(KIND.validate!(body({ filterable: true }), ctx('projects.f0', others))).toEqual([]);
    expect(
      KIND.validate!(body({ type: 'integer' }), ctx('projects.f0', { 'projects.f0': body() })),
    ).toEqual([TYPE_KEPT]);
  });

  it('keeps a retired field’s type: only a deleted field comes back as another type', () => {
    // Retired: nothing in force, but the newest activated body was text.
    expect(KIND.validate!(body({ type: 'integer' }), ctx('projects.f0', {}, body()))).toEqual([
      TYPE_KEPT,
    ]);
    expect(KIND.validate!(body(), ctx('projects.f0', {}, body()))).toEqual([]);
    // Deleted (its values purged): a new type is a new field.
    expect(
      KIND.validate!(body({ type: 'integer' }), ctx('projects.f0', {}, body({ deleted: true }))),
    ).toEqual([]);
    // A body an earlier release stored, read by its type alone.
    expect(
      KIND.validate!(body(), ctx('projects.f0', {}, { type: 'integer', legacy: true })),
    ).toEqual([TYPE_KEPT]);
  });

  it('lowers a tag only with two people, measured against the newest activated body', () => {
    // A direct field retired and added again as holding no personal data.
    expect(fieldNeedsTwo(body(), body({ personalData: 'direct' }))).toBe(true);
    expect(fieldNeedsTwo(body(), body({ personalData: 'direct', deleted: true }))).toBe(true);
    expect(fieldNeedsTwo(body({ personalData: 'direct' }), body())).toBe(false);
  });

  it('keeps filterable text short enough for its index', () => {
    const parses = (over: Record<string, unknown>) =>
      CustomFieldBody.safeParse({ ...body(), ...over }).success;
    expect(parses({ filterable: true })).toBe(true);
    expect(parses({ filterable: true, validation: { maxLength: 1000 } })).toBe(true);
    expect(parses({ filterable: true, validation: { maxLength: 1001 } })).toBe(false);
    expect(parses({ filterable: true, validation: { maxLength: 4096 } })).toBe(false);
    expect(parses({ validation: { maxLength: 4096 } })).toBe(true);
    // 900 characters of a three-byte script are 2700 bytes: too long for a btree entry.
    const long = 'अ'.repeat(900);
    expect(valueProblem(body({ validation: { maxLength: 1000 } }), long)).toBeNull();
    expect(valueProblem(body({ filterable: true, validation: { maxLength: 1000 } }), long)).toBe(
      'at most 2400 bytes in a filterable field',
    );
  });

  it('gives a vendor audience only with the record type’s vendor permissions', () => {
    const projects = CUSTOM_RECORDS.find((r) => r.name === 'projects')!;
    expect(recordTypeProblems([{ ...projects, vendorRead: null }])).toEqual([
      'projects: vendor permissions exactly when it has a vendor',
    ]);
    expect(recordTypeProblems([{ ...projects, vendorStates: ['paid'] }])).toEqual([
      'projects: vendor states must be its own states, for its vendor',
    ]);
    // Materials orders are Commerce's record type: registered where the default edition has it.
    if (!partOn(DEFAULT_EDITION, 'commerce')) return;
    const orders = CUSTOM_RECORDS.find((r) => r.name === 'materials_orders')!;
    expect(orders).toMatchObject({
      vendorRead: 'org:orders:read',
      vendorWrite: 'org:orders:manage',
    });
    expect(orders.vendorStates).not.toContain('pending_payment');
    expect(orders.vendorStates).toContain('paid');
  });

  it('is not given to the customer or vendor to write while a policy reads it (R3-11 ADAPT-2)', () => {
    const named = (by: { kind: string; key: string }[], standing = false): ItemContext => ({
      ...ctx('projects.roof_type'),
      standing,
      namedBy: () => by,
    });
    const policy = [{ kind: 'approval_policy', key: 'projects.quote.review' }];
    const written = body({ audiences: { customer: 'write', vendor: 'none' } });
    expect(KIND.validate!(written, named(policy))).toEqual([
      'audiences: the approval policy for projects.quote.review reads this field, so the customer and vendor do not write it',
    ]);
    expect(
      KIND.validate!(body({ audiences: { customer: 'read', vendor: 'write' } }), named(policy)),
    ).toHaveLength(1);
    // Read only, or read by an automation alone: as before.
    expect(
      KIND.validate!(body({ audiences: { customer: 'read', vendor: 'read' } }), named(policy)),
    ).toEqual([]);
    expect(
      KIND.validate!(written, named([{ kind: 'automation', key: 'leads.follow_up' }])),
    ).toEqual([]);
    // At boot the policy is what no longer fits (A5), not the field.
    expect(KIND.validate!(written, named(policy, true))).toEqual([]);
    expect(KIND.keptWhileNamed).toBe(true);
  });
});

describe('values', () => {
  it('checks each type', () => {
    const cases: [Record<string, unknown>, unknown, boolean][] = [
      [{ type: 'text' }, 'Ok', true],
      [{ type: 'text' }, '   ', false],
      [{ type: 'text', validation: { maxLength: 3 } }, 'four', false],
      [{ type: 'text', validation: { pattern: '^\\d{6}$' } }, '560038', true],
      [{ type: 'integer', validation: { min: 1, max: 10 } }, 11, false],
      [{ type: 'integer' }, 1.5, false],
      [{ type: 'decimal' }, 1.5, true],
      [{ type: 'money' }, 150_000, true],
      [{ type: 'boolean' }, 'yes', false],
      [{ type: 'date' }, '2026-02-28', true],
      [{ type: 'date' }, '2026-02-30', false],
      [{ type: 'date' }, '26-10-2026', false],
      [{ type: 'select', validation: { options: [{ value: 'a', label: 'A' }] } }, 'a', true],
      [{ type: 'select', validation: { options: [{ value: 'a', label: 'A' }] } }, 'b', false],
      [
        { type: 'multiselect', validation: { options: [{ value: 'a', label: 'A' }] } },
        ['a', 'a'],
        false,
      ],
      [{ type: 'email' }, 'priya@example.in', true],
      [{ type: 'phone' }, '+919876543210', true],
      [{ type: 'phone' }, '+15551234567', false],
      [{ type: 'url' }, 'http://example.com', false],
      [{ type: 'url' }, 'https://example.com/plan.pdf', true],
      [{ type: 'pincode' }, '060038', false],
      [{ type: 'attachment' }, 'med_01M4T000000000000000000001', true],
      [{ type: 'text' }, 'x'.repeat(5000), false],
    ];
    for (const [over, value, ok] of cases) {
      expect(valueProblem(body(over), value) === null, JSON.stringify([over, value])).toBe(ok);
    }
  });

  it('strips what a viewer may not read, out of scope or of the wrong type', () => {
    const defs = [
      def('area', { type: 'decimal', audiences: { customer: 'read' } }),
      def('risk', { staffRead: ['projects:disputes:resolve'] }),
      def('panels', { type: 'integer', serviceCodes: ['painting'] }),
    ];
    const stored = { area: 12.5, risk: 'hidden', panels: 3, retired: 'kept' };
    expect(
      visibleValues(defs, stored, { kind: 'staff', permissions: ['projects:read'] }, SOLAR),
    ).toEqual({ area: 12.5 });
    expect(
      visibleValues(
        defs,
        stored,
        { kind: 'staff', permissions: ['projects:disputes:resolve'] },
        SOLAR,
      ),
    ).toEqual({ risk: 'hidden' });
    expect(visibleValues(defs, stored, { kind: 'party', audiences: ['customer'] }, SOLAR)).toEqual({
      area: 12.5,
    });
    expect(visibleValues(defs, stored, { kind: 'party', audiences: ['vendor'] }, SOLAR)).toEqual(
      {},
    );
    expect(
      visibleValues(
        [def('area', { type: 'decimal' })],
        { area: 'text' },
        {
          kind: 'staff',
          permissions: ['projects:read'],
        },
        SOLAR,
      ),
    ).toEqual({});
  });

  it('plans a write: forbidden whole, invalid per field, required, normalised', () => {
    const defs = [
      def('area', { type: 'decimal', audiences: { customer: 'write' } }),
      def('phone', {
        type: 'phone',
        audiences: { customer: 'write' },
        requiredWhen: ['requested'],
      }),
      def('risk'),
    ];
    const customer = { kind: 'party', audiences: ['customer'] } as const;
    expect(
      planWrite({ defs, viewer: customer, record: SOLAR, stored: {}, patch: { risk: 'x' } }),
    ).toEqual({ ok: false, code: 'CUSTOM_FIELD_FORBIDDEN', fields: ['risk'] });
    expect(
      planWrite({ defs, viewer: customer, record: SOLAR, stored: {}, patch: { nope: 1 } }),
    ).toEqual({ ok: false, code: 'CUSTOM_FIELD_FORBIDDEN', fields: ['nope'] });
    expect(
      planWrite({ defs, viewer: customer, record: SOLAR, stored: {}, patch: { area: 'big' } }),
    ).toEqual({
      ok: false,
      code: 'CUSTOM_FIELD_INVALID',
      problems: { area: 'must be a number', phone: 'required' },
    });
    const ok = planWrite({
      defs,
      viewer: customer,
      record: SOLAR,
      stored: { risk: 'kept', area: 1 },
      patch: { phone: '9876543210', area: null },
    });
    expect(ok).toMatchObject({ ok: true, next: { risk: 'kept', phone: '+919876543210' } });
    expect(ok.ok && ok.changed.map((d) => d.field).sort()).toEqual(['area', 'phone']);
    // Staff without the field's write permission are refused it too.
    expect(
      planWrite({
        defs,
        viewer: { kind: 'staff', permissions: ['projects:read'] },
        record: SOLAR,
        stored: {},
        patch: { risk: 'x' },
      }),
    ).toMatchObject({ ok: false, code: 'CUSTOM_FIELD_FORBIDDEN' });
  });
});

describe('what leaves a personal field', () => {
  it('audits only that a personal field changed, never its value or a digest', () => {
    expect(auditValue('none', 'Gate 4411')).toBe('Gate 4411');
    expect(auditValue('none', undefined)).toBeNull();
    expect(auditValue('direct', '+919876543210')).toBe('changed');
    expect(auditValue('sensitive', 'diabetic')).toBe('changed');
    expect(auditValue('direct', undefined)).toBe('changed');
  });

  it('sends a personal field’s value as null, marked redacted', () => {
    expect(eventValue('none', 'rcc')).toEqual({ value: 'rcc', redacted: false });
    expect(eventValue('direct', '+919876543210')).toEqual({ value: null, redacted: true });
    expect(eventValue('sensitive', null)).toEqual({ value: null, redacted: true });
  });
});

describe('the activation job’s indexes', () => {
  const index = (over: Partial<{ valid: boolean; building: boolean }> = {}) => ({
    name: 'cfx_projects_plot_area_n',
    valid: true,
    building: false,
    ...over,
  });

  it('never drops an index another instance is still building', () => {
    // Invalid while a concurrent build runs: left alone, wanted or not.
    expect(indexAction(index({ valid: false, building: true }), true, false)).toBe('wait');
    expect(indexAction(index({ valid: false, building: true }), false, false)).toBe('wait');
    // Invalid with no build running: a failed build, dropped and built again.
    expect(indexAction(index({ valid: false }), true, false)).toBe('drop');
    expect(indexAction(index(), true, false)).toBe('keep');
    expect(indexAction(index(), false, false)).toBe('drop');
  });

  it('backs off an index whose build failed, longer each time', () => {
    // A failed build's leftover waits out its back-off instead of being rebuilt every pass.
    expect(indexAction(index({ valid: false }), true, true)).toBe('wait');
    expect(indexRetryMs(1)).toBe(INDEX_RETRY_MS);
    expect(indexRetryMs(2)).toBe(2 * INDEX_RETRY_MS);
    expect(indexRetryMs(3)).toBe(4 * INDEX_RETRY_MS);
    expect(indexRetryMs(30)).toBe(INDEX_RETRY_MAX_MS);
  });
});

describe('indexes', () => {
  it('names each field’s index within Postgres’ 63 characters', () => {
    expect(indexName('projects', 'plot_area', 'number')).toBe('cfx_projects_plot_area_n');
    const long = indexName('enquiry_offerings_with_a_long_name', 'a'.repeat(32), 'text');
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long).toMatch(/^cfx_[0-9a-f]{40}_t$/);
    expect(() => expressionText("x'; drop table projects; --", 'text')).toThrow();
    expect(expressionText('plot_area', 'text')).toBe(`("custom" ->> 'plot_area')`);
  });
});
