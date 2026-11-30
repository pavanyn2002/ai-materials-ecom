// A preview in words (adaptability.md §10.2, A6; R3-37): which drafts need one, an effect's counts,
// each sample on a line, and where the page sends the viewer back.
import { describe, expect, it } from 'vitest';
import {
  changeText,
  countsText,
  itemNeedsPreview,
  previewReturn,
  ruleText,
  sampleText,
  settingNeedsPreview,
} from '../src/lib/previews';

describe('which drafts A6 asks a preview of', () => {
  const setting = (over: Partial<Parameters<typeof settingNeedsPreview>[0]>) => ({
    approval: 'two' as const,
    kind: 'commercial',
    policy: null,
    unit: 'count',
    ...over,
  });

  it('settings: two people and money, tax or a published policy', () => {
    expect(settingNeedsPreview(setting({ kind: 'statutory', unit: 'bps' }))).toBe(true);
    expect(settingNeedsPreview(setting({ policy: 'refunds', unit: 'minutes' }))).toBe(true);
    expect(settingNeedsPreview(setting({ unit: 'paise' }))).toBe(true);
    expect(settingNeedsPreview(setting({ unit: 'days' }))).toBe(false);
    expect(settingNeedsPreview(setting({ approval: 'one', unit: 'bps' }))).toBe(false);
  });

  it('definitions: a two-person revision of a kind core-api previews', () => {
    const kind = { kind: 'approval_policy' };
    expect(itemNeedsPreview({ twoPerson: true }, { ...kind, previewed: true })).toBe(true);
    expect(itemNeedsPreview({ twoPerson: false }, { ...kind, previewed: true })).toBe(false);
    expect(itemNeedsPreview({ twoPerson: true }, { ...kind, previewed: false })).toBe(false);
    // A kind from a client generated before `previewed`: not previewed.
    expect(itemNeedsPreview({ twoPerson: true }, kind)).toBe(false);
    expect(itemNeedsPreview({ twoPerson: true }, undefined)).toBe(false);
  });
});

describe('an effect in words', () => {
  it('counts, zeros left out', () => {
    expect(countsText({ examined: 4, changed: 1, unchanged: 3, unpriced: 0 })).toBe(
      '4 looked at, 1 change, 3 stay as they are',
    );
    expect(countsText({ webPercent: 82.5, proPercent: 0 })).toBe('web 82.5%');
    expect(countsText({})).toBe('Nothing to count.');
  });

  it('figures both ways, and a document without a rule', () => {
    expect(
      changeText({ inForcePaise: '59000', withDraftsPaise: '82600', changePaise: '23600' }),
    ).toBe('₹590.00 → ₹826.00 (+₹236.00)');
    expect(changeText({ inForcePaise: '100', withDraftsPaise: '50', changePaise: '-50' })).toBe(
      '₹1.00 → ₹0.50 (−₹0.50)',
    );
    expect(changeText({ inForcePaise: '100', withDraftsPaise: '100', changePaise: '0' })).toBe(
      '₹1.00 → ₹1.00 (no change)',
    );
    expect(changeText({ inForcePaise: null, withDraftsPaise: '100' })).toBe(
      'no rule to price with',
    );
  });

  it('each sample on one line, by its effect', () => {
    expect(
      sampleText('quotes', {
        id: 'pqt_1',
        city: 'Bengaluru',
        commission: { inForcePaise: '23600', withDraftsPaise: '47200', changePaise: '23600' },
        fee: { inForcePaise: '0', withDraftsPaise: '0', changePaise: '0' },
      }),
    ).toBe(
      'pqt_1 (Bengaluru): commission ₹236.00 → ₹472.00 (+₹236.00); fee ₹0.00 → ₹0.00 (no change)',
    );
    expect(
      sampleText('stage_work', {
        id: 'prj_1',
        kind: 'project',
        city: 'Bengaluru',
        state: 'quoting',
        stopsAt: 'contracted',
        repinRefused: false,
        waitsFor: ['Site plan'],
      }),
    ).toBe('project prj_1 (Bengaluru), quoting: would stop at contracted: waits for Site plan');
    expect(sampleText('contracts', { id: 'pct_1', valuePaise: '1180000' })).toBe(
      'pct_1: kept as drawn up, ₹11,800.00',
    );
    expect(sampleText('document_render', { sample: 0, problems: [] })).toBe('Sample 1: passes');
    expect(
      sampleText('golden_cases', { pack: 'IN-FY2026-27', version: 2, name: 'TDS', pass: false }),
    ).toBe('IN-FY2026-27 v2 TDS: fails');
  });

  it('a proposed rule', () => {
    const base = {
      type: 'pricing_rule' as const,
      scope: 'default',
      effectiveFrom: '2026-11-01T00:00:00.000Z',
    };
    expect(ruleText({ ...base, kind: 'commission', rateBps: 250, amountPaise: null })).toBe(
      'Commission 2.5% on default',
    );
    expect(ruleText({ ...base, kind: 'platform_fee', rateBps: null, amountPaise: '4900' })).toBe(
      'Platform fee ₹49.00 on default',
    );
  });
});

describe('where the page sends the viewer back', () => {
  it('the console or the pricing page only', () => {
    expect(previewReturn('/settings/approvals')).toBe('/settings/approvals');
    expect(previewReturn('/settings/customise/approval_policy/pricing.promotion.activate')).toBe(
      '/settings/customise/approval_policy/pricing.promotion.activate',
    );
    expect(previewReturn('/admin/pricing')).toBe('/admin/pricing');
    expect(previewReturn('https://evil.example')).toBe('/settings/approvals');
    expect(previewReturn('/settings/../admin')).toBe('/settings/approvals');
    expect(previewReturn(undefined)).toBe('/settings/approvals');
  });
});
