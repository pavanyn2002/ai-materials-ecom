// The definition register's pure rules (docs/design/adaptability.md §3, §14): kinds and their
// bodies, the ITEM machine and who may take each step (A2, C5), dated starts (C4), the revision in
// force and pinned refs (A1, A3), and what boot disables (A5).
import type { Permission } from '@platform/authz';
import { AppError, DEFAULT_EDITION, partOn, type EditionPart } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ITEM_KINDS } from '../src/app';
import {
  assertCurrent,
  assertDraftable,
  assertMayActivate,
  assertMayEdit,
  assertMayReject,
  assertMayWithdraw,
  canonicalJson,
  createKindRegistry,
  DATED_LEAD_MS,
  defineItemKind,
  dependantsOf,
  disablePlan,
  inForceAt,
  isRetireRequest,
  ITEM,
  keyProblems,
  kindProblems,
  MAX_BODY_BYTES,
  MAX_REASON,
  needsTwo,
  nextAfter,
  parseBody,
  refOf,
  RETIRE_REQUEST,
  retireNeedsTwo,
  retireRequestBody,
  type ItemKind,
  type OpenRow,
  type TimelineRow,
} from '../src/modules/customise';

const NOW = new Date('2026-10-26T06:30:00.000Z');
const codeOf = (work: () => unknown) => {
  try {
    work();
    return null;
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
};

const FIELD = defineItemKind({
  kind: 'test_field',
  label: 'Field',
  help: 'Tests only.',
  schema: z.object({ label: z.string().min(1).max(40), sensitive: z.boolean().default(false) }),
  permission: 'customise:manage',
  // D-ADAPT-3: a sensitive field, or one turned sensitive, needs a second person.
  twoPerson: (body, previous) => body.sensitive || previous?.sensitive === true,
  validate: (body) => (body.label === 'gone' ? ['names a state this release removed'] : []),
});
const ENDPOINT = defineItemKind({
  kind: 'test_endpoint',
  label: 'Endpoint',
  help: 'Tests only.',
  schema: z.object({ url: z.string() }),
  permission: 'webhooks:manage',
  twoPerson: () => true,
});
const RULE = defineItemKind({
  kind: 'test_rule',
  label: 'Rule',
  help: 'Tests only.',
  schema: z.object({ endpoint: z.string() }),
  permission: 'customise:manage',
  twoPerson: () => false,
  dependsOn: (body) => [{ kind: 'test_endpoint', key: body.endpoint }],
});
const LEVY = defineItemKind({
  kind: 'test_levy',
  label: 'Levy',
  help: 'Tests only.',
  schema: z.object({ code: z.string() }),
  permission: 'customise:manage',
  statutory: true,
  dated: true,
  twoPerson: () => false,
});
const KINDS = createKindRegistry([FIELD, ENDPOINT, RULE, LEVY] as ItemKind[]);

const actor = (id: string, permissions: string[]) => ({
  id,
  permissions: permissions as Permission[],
});
const AUTHOR = actor('usr_author', ['customise:manage', 'config:activate']);
const SECOND = actor('usr_second', ['customise:manage', 'config:activate']);

describe('kinds', () => {
  it('ships each task’s kinds: stage templates (R3-20), custom fields (R3-24), packs (R3-34), approval policies (R3-26), automations and webhook endpoints (R3-28), enquiry lines (R3-22), document templates (R3-30), provider instances (R3-32), quote terms (TP-05), permit templates (TX-02)', () => {
    // Each kind with the module it comes from: a product's tree ships its own and the shared ones.
    const kinds: [string, EditionPart | null][] = [
      ['stage_template', 'projects'],
      ['custom_field', null],
      ['translation_pack', null],
      ['approval_policy', null],
      ['automation', null],
      ['webhook_endpoint', null],
      ['enquiry_line', 'enquiries'],
      ['document_template', null],
      ['provider_instance', null],
      ['quote_term', 'projects'],
      ['permit_template', 'permits'],
    ];
    expect(ITEM_KINDS.map((k) => k.kind)).toEqual(
      kinds.filter(([, part]) => !part || partOn(DEFAULT_EDITION, part)).map(([kind]) => kind),
    );
    expect(kindProblems(ITEM_KINDS)).toEqual([]);
  });

  it('refuses a bad or repeated kind name', () => {
    expect(kindProblems([FIELD, FIELD] as ItemKind[])).toEqual(['test_field: declared twice']);
    expect(kindProblems([{ ...FIELD, kind: 'Bad-Name' }] as ItemKind[])).toEqual([
      'Bad-Name: not a kind name',
    ]);
    expect(() => createKindRegistry([FIELD, FIELD] as ItemKind[])).toThrow(/declared twice/);
  });

  it('parses a body by its schema, normalised, within the size bound', () => {
    expect(parseBody(FIELD, { label: 'Site area', extra: 1 })).toEqual({
      ok: true,
      body: { label: 'Site area', sensitive: false },
    });
    const refused = parseBody(FIELD, { label: '' });
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.problems[0]).toMatch(/^label: /);
    const huge = parseBody(ENDPOINT, { url: 'x'.repeat(MAX_BODY_BYTES) });
    expect(!huge.ok && huge.problems[0]).toMatch(/at most 262144/);
  });

  it('checks keys against the register and the kind', () => {
    expect(keyProblems(FIELD, 'leads.site_area')).toEqual([]);
    expect(keyProblems(FIELD, 'Leads')).toHaveLength(1);
    expect(keyProblems(FIELD, 'x')).toHaveLength(1);
    const narrow: ItemKind = { ...(FIELD as ItemKind), keyPattern: /^leads\./ };
    expect(keyProblems(narrow, 'projects.area')).toEqual(['key is not in this kind’s format']);
  });

  it('decides the second person from the body and the body in force (D-ADAPT-3)', () => {
    expect(needsTwo(FIELD as ItemKind, { label: 'a', sensitive: false }, null)).toBe(false);
    expect(needsTwo(FIELD as ItemKind, { label: 'a', sensitive: true }, null)).toBe(true);
    // Turning a sensitive field back to plain still needs two.
    expect(
      needsTwo(
        FIELD as ItemKind,
        { label: 'a', sensitive: false },
        { label: 'a', sensitive: true },
      ),
    ).toBe(true);
    // Statutory structure always needs two, whatever the kind says (C5).
    expect(needsTwo(LEVY as ItemKind, { code: 'CESS' }, null)).toBe(true);
  });

  it('hashes equal bodies equally, whatever their key order', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: null }], e: undefined })).toBe(
      '{"a":[{"c":null,"d":2}],"b":1}',
    );
  });
});

describe('the ITEM machine and who may act (A2, C5)', () => {
  const draft = { status: 'draft' as const, createdBy: AUTHOR.id, twoPerson: true };

  it('moves only along its transitions', () => {
    expect(ITEM.can('draft', 'active')).toBe(true);
    expect(ITEM.can('active', 'superseded')).toBe(true);
    expect(ITEM.can('active', 'disabled')).toBe(true);
    expect(ITEM.can('draft', 'disabled')).toBe(true);
    expect(ITEM.can('superseded', 'active')).toBe(false);
    expect(ITEM.can('disabled', 'active')).toBe(false);
    expect(ITEM.can('active', 'draft')).toBe(false);
  });

  it('refuses a two-person revision to its author and takes it from another', () => {
    expect(codeOf(() => assertMayActivate(FIELD as ItemKind, draft, AUTHOR))).toBe(
      'SECOND_PERSON_REQUIRED',
    );
    expect(codeOf(() => assertMayActivate(FIELD as ItemKind, draft, SECOND))).toBeNull();
    // The second person needs config:activate, and the kind's own permission.
    expect(
      codeOf(() =>
        assertMayActivate(FIELD as ItemKind, draft, actor('usr_x', ['customise:manage'])),
      ),
    ).toBe('FORBIDDEN');
    expect(codeOf(() => assertMayActivate(ENDPOINT as ItemKind, draft, SECOND))).toBe('FORBIDDEN');
    // A one-person revision: its author.
    expect(
      codeOf(() => assertMayActivate(FIELD as ItemKind, { ...draft, twoPerson: false }, AUTHOR)),
    ).toBeNull();
    expect(
      codeOf(() => assertMayActivate(FIELD as ItemKind, { ...draft, status: 'active' }, SECOND)),
    ).toBe('INVALID_TRANSITION');
  });

  it('asks Finance for statutory kinds (C5)', () => {
    expect(codeOf(() => assertMayEdit(LEVY as ItemKind, AUTHOR))).toBe('FORBIDDEN');
    expect(
      codeOf(() =>
        assertMayEdit(LEVY as ItemKind, actor('usr_f', ['customise:manage', 'config:tax:manage'])),
      ),
    ).toBeNull();
  });

  it('rejects with config:activate; withdraws drafts by their author; retires once started', () => {
    expect(codeOf(() => assertMayReject(FIELD as ItemKind, draft, AUTHOR))).toBeNull();
    expect(
      codeOf(() => assertMayReject(FIELD as ItemKind, draft, actor('usr_x', ['customise:manage']))),
    ).toBe('FORBIDDEN');
    const row = { ...draft, validFrom: null };
    expect(codeOf(() => assertMayWithdraw(FIELD as ItemKind, row, SECOND, NOW))).toBe('FORBIDDEN');
    expect(codeOf(() => assertMayWithdraw(FIELD as ItemKind, row, AUTHOR, NOW))).toBeNull();
    const active = { status: 'active' as const, createdBy: AUTHOR.id, validFrom: NOW };
    expect(codeOf(() => assertMayWithdraw(FIELD as ItemKind, active, SECOND, NOW))).toBeNull();
    const later = { ...active, validFrom: new Date(NOW.getTime() + 60_000) };
    expect(codeOf(() => assertMayWithdraw(FIELD as ItemKind, later, SECOND, NOW))).toBe(
      'ITEM_NOT_STARTED',
    );
    expect(codeOf(() => assertMayWithdraw(undefined, active, SECOND, NOW))).toBe(
      'ITEM_KIND_UNKNOWN',
    );
  });

  it('retires with a second person what took one, or would from nothing (R3-11 ADAPT-1)', () => {
    const plain = { body: { label: 'Area' }, twoPerson: false };
    expect(retireNeedsTwo(FIELD as ItemKind, plain)).toBe(false);
    // A sensitive field, an endpoint, a statutory levy: from nothing they take two people.
    expect(
      retireNeedsTwo(FIELD as ItemKind, { ...plain, body: { label: 'H', sensitive: true } }),
    ).toBe(true);
    expect(
      retireNeedsTwo(ENDPOINT as ItemKind, { body: { url: 'https://a' }, twoPerson: false }),
    ).toBe(true);
    expect(retireNeedsTwo(LEVY as ItemKind, { body: { code: 'CESS' }, twoPerson: false })).toBe(
      true,
    );
    // The revision took two people (a lowered tag), or this release cannot read its body.
    expect(retireNeedsTwo(FIELD as ItemKind, { ...plain, twoPerson: true })).toBe(true);
    expect(retireNeedsTwo(FIELD as ItemKind, { body: { label: '' }, twoPerson: false })).toBe(true);
  });

  it('knows a retire request’s body, which no kind drafts (ADAPT-1)', () => {
    expect(retireRequestBody(3)).toEqual({ [RETIRE_REQUEST]: { revision: 3 } });
    expect(isRetireRequest(retireRequestBody(1))).toBe(true);
    expect(isRetireRequest({ label: 'a', $retire: null })).toBe(true);
    expect(isRetireRequest({ label: 'a' })).toBe(false);
    expect(isRetireRequest([RETIRE_REQUEST])).toBe(false);
    expect(isRetireRequest(null)).toBe(false);
  });

  it('dates and cites what must be (C4, A8)', () => {
    const soon = new Date(NOW.getTime() + DATED_LEAD_MS - 1);
    const later = new Date(NOW.getTime() + DATED_LEAD_MS);
    expect(
      codeOf(() => assertDraftable(LEVY as ItemKind, { validFrom: soon, citation: 'N 1' }, NOW)),
    ).toBe('ITEM_DATE_TOO_SOON');
    expect(codeOf(() => assertDraftable(LEVY as ItemKind, { validFrom: later }, NOW))).toBe(
      'ITEM_INVALID',
    );
    expect(
      codeOf(() => assertDraftable(LEVY as ItemKind, { validFrom: later, citation: 'N 1' }, NOW)),
    ).toBeNull();
    expect(codeOf(() => assertDraftable(FIELD as ItemKind, { validFrom: later }, NOW))).toBe(
      'ITEM_INVALID',
    );
  });

  it('activates a draft only over the revision it was drafted against (A1)', () => {
    expect(codeOf(() => assertCurrent({ baseRevision: null }, null))).toBeNull();
    expect(codeOf(() => assertCurrent({ baseRevision: 2 }, { revision: 2 }))).toBeNull();
    expect(codeOf(() => assertCurrent({ baseRevision: 2 }, { revision: 3 }))).toBe('ITEM_STALE');
    expect(codeOf(() => assertCurrent({ baseRevision: 2 }, null))).toBe('ITEM_STALE');
  });
});

describe('the revision in force (A1, A3)', () => {
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const row = (over: Partial<TimelineRow>): TimelineRow => ({
    id: 'cfi_1',
    kind: 'test_field',
    key: 'leads.area',
    revision: 1,
    status: 'superseded',
    body: { label: 'one' },
    validFrom: at(0),
    closedAt: null,
    ...over,
  });

  it('is the latest started revision; a dated one waits for its start', () => {
    const rows = [
      row({}),
      row({
        id: 'cfi_2',
        revision: 2,
        status: 'active',
        validFrom: at(60),
        body: { label: 'two' },
      }),
    ];
    expect(inForceAt(rows, at(-1))).toBeNull();
    expect(inForceAt(rows, at(30))?.revision).toBe(1);
    expect(inForceAt(rows, at(60))?.revision).toBe(2);
    expect(nextAfter(rows, at(30))?.revision).toBe(2);
    expect(nextAfter(rows, at(60))).toBeNull();
    expect(refOf(rows[1]!)).toEqual({
      kind: 'test_field',
      key: 'leads.area',
      itemId: 'cfi_2',
      revision: 2,
    });
  });

  it('is none once retired or disabled: the shipped default applies (A5)', () => {
    const retired = [row({ status: 'withdrawn', closedAt: at(10) })];
    expect(inForceAt(retired, at(5))?.revision).toBe(1);
    expect(inForceAt(retired, at(10))).toBeNull();
    const disabled = [
      row({}),
      row({ id: 'cfi_2', revision: 2, status: 'disabled', validFrom: at(5), closedAt: at(20) }),
    ];
    expect(inForceAt(disabled, at(10))?.revision).toBe(2);
    expect(inForceAt(disabled, at(20))).toBeNull();
  });
});

describe('what boot disables (A5)', () => {
  const open = (over: Partial<OpenRow>): OpenRow => ({
    id: 'cfi_a',
    kind: 'test_field',
    key: 'leads.area',
    status: 'active',
    body: { label: 'Area', sensitive: false },
    ...over,
  });

  it('keeps what fits and disables a missing kind, active or draft, with the reason', () => {
    const plan = disablePlan(
      [
        open({}),
        open({ id: 'cfi_b', kind: 'test_gone', key: 'x.y' }),
        open({ id: 'cfi_c', kind: 'test_gone', key: 'x.z', status: 'draft' }),
        // A draft of a kind the release has stays for its decision.
        open({ id: 'cfi_d', status: 'draft', body: { label: '' } }),
      ],
      KINDS,
      NOW,
    );
    expect(plan).toEqual([
      { id: 'cfi_b', reason: 'The kind "test_gone" is not in this release.' },
      { id: 'cfi_c', reason: 'The kind "test_gone" is not in this release.' },
    ]);
  });

  it('disables a body that no longer fits, and what names it, in turn', () => {
    const plan = disablePlan(
      [
        open({ id: 'cfi_a', body: { label: 'gone' } }),
        open({ id: 'cfi_e', kind: 'test_endpoint', key: 'crm', body: { url: 7 } }),
        open({ id: 'cfi_r', kind: 'test_rule', key: 'notify', body: { endpoint: 'crm' } }),
        open({ id: 'cfi_s', kind: 'test_rule', key: 'other', body: { endpoint: 'missing' } }),
      ],
      KINDS,
      NOW,
    );
    expect(plan.map((p) => p.id).sort()).toEqual(['cfi_a', 'cfi_e', 'cfi_r', 'cfi_s']);
    expect(plan.find((p) => p.id === 'cfi_a')?.reason).toBe(
      'It no longer fits this release: names a state this release removed',
    );
    expect(plan.find((p) => p.id === 'cfi_r')?.reason).toBe(
      'It names test_endpoint "crm", which is not in force.',
    );
  });

  it('after a change, leaves kinds this instance does not know alone (a rolling deploy)', () => {
    const rows = [
      open({ id: 'cfi_b', kind: 'test_gone', key: 'x.y' }),
      open({ id: 'cfi_c', kind: 'test_gone', key: 'x.z', status: 'draft' }),
    ];
    expect(disablePlan(rows, KINDS, NOW, { unknownKinds: 'keep' })).toEqual([]);
    expect(disablePlan(rows, KINDS, NOW).map((p) => p.id)).toEqual(['cfi_b', 'cfi_c']);
  });

  it('after a change, checks only what names the changed item, in turn', () => {
    const rows = [
      // Does not fit, but names nothing that changed: boot's to judge.
      open({ id: 'cfi_a', body: { label: 'gone' } }),
      open({ id: 'cfi_r', kind: 'test_rule', key: 'notify', body: { endpoint: 'crm' } }),
      open({ id: 'cfi_s', kind: 'test_rule', key: 'other', body: { endpoint: 'erp' } }),
    ];
    expect(dependantsOf(rows, KINDS, { kind: 'test_endpoint', key: 'crm' })).toEqual(
      new Set(['cfi_r']),
    );
    // crm was retired: its rule goes; erp's rule is not checked.
    expect(
      disablePlan(rows, KINDS, NOW, {
        unknownKinds: 'keep',
        changed: { kind: 'test_endpoint', key: 'crm' },
      }),
    ).toEqual([{ id: 'cfi_r', reason: 'It names test_endpoint "crm", which is not in force.' }]);
    // The full check (boot) takes all three.
    expect(
      disablePlan(rows, KINDS, NOW)
        .map((p) => p.id)
        .sort(),
    ).toEqual(['cfi_a', 'cfi_r', 'cfi_s']);
  });

  it('after a change, leaves a dependant this instance cannot parse for boot', () => {
    const rows = [
      open({ id: 'cfi_e', kind: 'test_endpoint', key: 'crm', body: { url: 'https://crm' } }),
      open({ id: 'cfi_r', kind: 'test_rule', key: 'notify', body: { endpoint: 7 } }),
    ];
    const changed = { kind: 'test_endpoint', key: 'crm' };
    expect(disablePlan(rows, KINDS, NOW, { unknownKinds: 'keep', changed })).toEqual([]);
  });

  it('keeps a reason within its column', () => {
    const plan = disablePlan([open({ kind: 'x'.repeat(2000) })], KINDS, NOW);
    expect(plan[0]!.reason).toHaveLength(MAX_REASON);
  });
});
