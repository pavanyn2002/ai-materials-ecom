// The Customise console (adaptability.md §3, R3-13): who may do what with a definition, a draft read
// from the generic form, what changed between revisions, where forms return, and the refusals in
// words.
import { describe, expect, it } from 'vitest';
import {
  bodyDiff,
  customiseError,
  customisePath,
  itemDecisionText,
  itemDraftFrom,
  itemMoves,
  mayDraft,
  problemsOf,
  retiresRevision,
  type Item,
} from '../src/lib/customise';
import { errorText, noticeText } from '../src/lib/messages';
import { MODULES } from '../src/modules';

const NOW = new Date('2026-10-26T06:30:00.000Z');
const KIND = { permission: 'customise:manage' as const, statutory: false };
const AUTHOR = { userId: 'usr_a', permissions: ['customise:manage', 'config:activate'] };
const SECOND = { userId: 'usr_b', permissions: ['customise:manage', 'config:activate'] };
const READER = { userId: 'usr_c', permissions: ['customise:read'] };

const item = (
  over: Partial<Item> = {},
): Pick<Item, 'status' | 'twoPerson' | 'createdBy' | 'validFrom'> => ({
  status: 'draft',
  twoPerson: true,
  createdBy: AUTHOR.userId,
  validFrom: null,
  ...over,
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('who may do what (A2)', () => {
  it('lets a second person decide a two-person draft, never its author', () => {
    expect(itemMoves(item(), KIND, AUTHOR, NOW)).toEqual({
      activate: false,
      reject: true,
      withdraw: true,
      retire: false,
      ownDraft: true,
    });
    expect(itemMoves(item(), KIND, SECOND, NOW)).toMatchObject({
      activate: true,
      reject: true,
      withdraw: false,
    });
    expect(itemMoves(item(), KIND, READER, NOW)).toMatchObject({ activate: false, reject: false });
    // A kind the release lacks offers no decision.
    expect(itemMoves(item(), undefined, SECOND, NOW).activate).toBe(false);
  });

  it('retires an item in force, not one still to start', () => {
    const active = item({ status: 'active', validFrom: '2026-10-26T06:00:00.000Z' });
    expect(itemMoves(active, KIND, SECOND, NOW).retire).toBe(true);
    const later = item({ status: 'active', validFrom: '2026-10-27T06:00:00.000Z' });
    expect(itemMoves(later, KIND, SECOND, NOW).retire).toBe(false);
  });

  it('knows a retire request, which retires the revision it names (R3-11 ADAPT-1)', () => {
    expect(retiresRevision({ body: { $retire: { revision: 3 } } })).toBe(3);
    expect(retiresRevision({ body: { label: 'Area' } })).toBeNull();
    expect(retiresRevision({ body: null })).toBeNull();
    expect(retiresRevision({ body: { $retire: { revision: 'x' } } })).toBeNull();
    // A request is a two-person draft: its author does not confirm it.
    expect(itemMoves(item(), KIND, AUTHOR, NOW).activate).toBe(false);
    expect(noticeText('item_retire_requested')).toMatch(/another admin/);
    expect(errorText('ITEM_IN_USE')).toMatch(/reads this field/);
    expect(errorText('SCOPE_WIDER')).toMatch(/work in every city/);
  });

  it('asks Finance for statutory kinds', () => {
    expect(mayDraft({ ...KIND, statutory: true }, AUTHOR.permissions)).toBe(false);
    expect(
      mayDraft({ ...KIND, statutory: true }, [...AUTHOR.permissions, 'config:tax:manage']),
    ).toBe(true);
    expect(itemDecisionText({ twoPerson: true })).toBe('Two people decide');
  });
});

describe('the generic draft form', () => {
  it('reads the key, the body as JSON and the note', () => {
    expect(
      itemDraftFrom(
        'custom_field',
        form({ key: ' leads.area ', body: '{"label":"Area"}', note: '' }),
      ),
    ).toEqual({
      ok: true,
      body: { kind: 'custom_field', key: 'leads.area', body: { label: 'Area' } },
    });
    expect(itemDraftFrom('custom_field', form({ key: 'Leads', body: '{}' }))).toEqual({
      ok: false,
      error: 'item_key',
    });
    expect(itemDraftFrom('custom_field', form({ key: 'leads.a', body: '{nope' }))).toEqual({
      ok: false,
      error: 'item_body',
    });
    expect(
      itemDraftFrom('custom_field', form({ key: 'leads.a', body: '{}', note: 'x'.repeat(501) })),
    ).toEqual({ ok: false, error: 'item_note' });
  });

  it('sends a dated kind’s start (India time) and a statutory kind’s citation', () => {
    const typed = {
      key: 'gst.levy',
      body: '{"code":"x"}',
      validFrom: '2026-11-01T09:30',
      citation: ' Notification 12/2026 ',
    };
    expect(itemDraftFrom('levy', form(typed), { dated: true, statutory: true })).toEqual({
      ok: true,
      body: {
        kind: 'levy',
        key: 'gst.levy',
        body: { code: 'x' },
        validFrom: '2026-11-01T04:00:00.000Z',
        citation: 'Notification 12/2026',
      },
    });
    // Neither is sent for a kind that takes none.
    expect(itemDraftFrom('levy', form(typed))).toEqual({
      ok: true,
      body: { kind: 'levy', key: 'gst.levy', body: { code: 'x' } },
    });
    expect(itemDraftFrom('levy', form({ ...typed, validFrom: '' }), { dated: true })).toEqual({
      ok: false,
      error: 'item_valid_from',
    });
    expect(itemDraftFrom('levy', form({ ...typed, citation: ' ' }), { statutory: true })).toEqual({
      ok: false,
      error: 'item_citation',
    });
    expect(errorText('item_valid_from')).toMatch(/India time/);
    expect(errorText('item_citation')).toMatch(/Cite/);
  });
});

describe('what changed between revisions', () => {
  it('lists fields added, removed and changed, nested by path', () => {
    expect(
      bodyDiff(
        { label: 'Area', rules: { min: 1, max: 10 }, old: true },
        { label: 'Site area', rules: { min: 1, max: 20 }, options: ['a'] },
      ),
    ).toEqual([
      { path: 'label', change: 'changed', before: '"Area"', after: '"Site area"' },
      { path: 'old', change: 'removed', before: 'true' },
      { path: 'options', change: 'added', after: '["a"]' },
      { path: 'rules.max', change: 'changed', before: '10', after: '20' },
    ]);
    expect(bodyDiff({ a: [1] }, { a: [1] })).toEqual([]);
    expect(bodyDiff(1, 2)).toEqual([
      { path: '(body)', change: 'changed', before: '1', after: '2' },
    ]);
  });
});

describe('after an action', () => {
  it('returns only within the console', () => {
    expect(customisePath('/settings/customise/custom_field/leads.area')).toBe(
      '/settings/customise/custom_field/leads.area',
    );
    expect(customisePath('/settings/approvals')).toBe('/settings/approvals');
    // A language's pack drafts are decided on its page (R3-35).
    expect(customisePath('/settings/languages/ta')).toBe('/settings/languages/ta');
    expect(customisePath('/settings/languages/ta/x')).toBe('/settings/customise');
    expect(customisePath('https://evil.example')).toBe('/settings/customise');
    expect(customisePath('/settings/customise/../../x')).toBe('/settings/customise');
  });

  it('puts the refusals and notices in words', () => {
    expect(customiseError({ error: { code: 'INVALID_TRANSITION' } })).toBe('item_state');
    expect(customiseError({ error: { code: 'ITEM_STALE' } })).toBe('ITEM_STALE');
    expect(errorText('ITEM_STALE')).toMatch(/Draft it again/);
    expect(errorText('ITEM_DEPENDENCY_MISSING')).toMatch(/not in force/);
    expect(noticeText('item_drafted')).toMatch(/Another admin activates it/);
    expect(problemsOf({ error: { details: { problems: ['label: Too small', 3] } } })).toEqual([
      'label: Too small',
    ]);
  });

  it('shows Customise to staff who read it', () => {
    expect(MODULES.find((m) => m.key === 'customise')).toMatchObject({
      href: '/settings/customise',
      permission: 'customise:read',
    });
  });
});
