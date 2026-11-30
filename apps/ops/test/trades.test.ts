// Trades as Ops keep them (services-and-pages.md §1 S1, S2, §4): the forms' reading, the rows, the
// pickers and the refusals in words.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  isTradeStatus,
  readClassification,
  readNewTrade,
  readPosition,
  readTradeChange,
  tradeError,
  tradeNameOf,
  tradeOptions,
  tradeRow,
  type Trade,
} from '../src/lib/trades';

const trade = (over: Partial<Trade> = {}): Trade => ({
  code: 'solar_install',
  name: 'Solar installation',
  description: null,
  houseKeeping: false,
  classifiedNote: null,
  status: 'active',
  position: 10,
  updatedAt: '2026-10-18T06:30:00.000Z',
  ...over,
});

const fields = { name: 'Solar installation', description: '', position: '' };

describe('reading the trade forms', () => {
  it('reads an order as a whole number up to 10,000, or none', () => {
    expect(readPosition('')).toBeUndefined();
    expect(readPosition(' 40 ')).toBe(40);
    expect(readPosition('10000')).toBe(10_000);
    expect(readPosition('10001')).toBeNull();
    expect(readPosition('-1')).toBeNull();
    expect(readPosition('1.5')).toBeNull();
  });

  it('reads a new trade with its code', () => {
    expect(readNewTrade({ code: ' solar_install ', ...fields, position: '5' })).toEqual({
      ok: true,
      body: { code: 'solar_install', name: 'Solar installation', description: null, position: 5 },
    });
    expect(readNewTrade({ code: 'Solar', ...fields })).toEqual({ ok: false, error: 'trade_code' });
    expect(readNewTrade({ code: '1solar', ...fields })).toEqual({ ok: false, error: 'trade_code' });
    expect(readNewTrade({ code: 'solar', ...fields, name: 'S' })).toEqual({
      ok: false,
      error: 'trade_name',
    });
  });

  it('reads an edit, leaving out an empty order', () => {
    expect(readTradeChange({ ...fields, description: ' Rooftop panels ' })).toEqual({
      ok: true,
      body: { name: 'Solar installation', description: 'Rooftop panels' },
    });
    expect(readTradeChange({ ...fields, name: 'x'.repeat(61) })).toEqual({
      ok: false,
      error: 'trade_name',
    });
    expect(readTradeChange({ ...fields, description: 'x'.repeat(301) })).toEqual({
      ok: false,
      error: 'trade_description',
    });
    expect(readTradeChange({ ...fields, position: 'first' })).toEqual({
      ok: false,
      error: 'position',
    });
  });

  it('takes a classification only with a choice and a reading of 10–500 characters', () => {
    const note = 'Not a house-keeping service under s.9(5)';
    expect(readClassification({ houseKeeping: 'no', note: ` ${note} ` })).toEqual({
      ok: true,
      body: { houseKeeping: false, note },
    });
    expect(readClassification({ houseKeeping: 'yes', note })).toEqual({
      ok: true,
      body: { houseKeeping: true, note },
    });
    expect(readClassification({ houseKeeping: '', note })).toEqual({
      ok: false,
      error: 'classify_choice',
    });
    expect(readClassification({ houseKeeping: 'yes', note: 'too short' })).toEqual({
      ok: false,
      error: 'classify_note',
    });
    expect(readClassification({ houseKeeping: 'yes', note: 'x'.repeat(501) })).toEqual({
      ok: false,
      error: 'classify_note',
    });
  });
});

describe('the trades list and pickers', () => {
  it('says whether unregistered vendors may take a trade, with its reading', () => {
    const row = tradeRow(trade({ houseKeeping: true, classifiedNote: 'Plumbing is s.9(5)' }));
    expect(row).toMatchObject({
      houseKeeping: 'Yes: unregistered vendors may take it',
      note: 'Plumbing is s.9(5)',
      statusLabel: 'Active',
      tone: 'success',
      position: 10,
    });
    expect(row.updated).toMatch(/18 Oct 2026/);
    expect(tradeRow(trade({ status: 'archived' }))).toMatchObject({
      houseKeeping: 'No: GST-registered only',
      statusLabel: 'Archived',
      tone: 'neutral',
    });
    expect(isTradeStatus('archived')).toBe(true);
    expect(isTradeStatus('deleted')).toBe(false);
  });

  it('offers active trades, and keeps an archived one a service already has', () => {
    const trades = [
      trade(),
      trade({ code: 'tiling', name: 'Tiling' }),
      trade({ code: 'masonry', name: 'Masonry', status: 'archived' }),
    ];
    expect(tradeOptions(trades)).toEqual([
      { value: 'solar_install', label: 'Solar installation' },
      { value: 'tiling', label: 'Tiling' },
    ]);
    expect(tradeOptions(trades, 'masonry').at(-1)).toEqual({
      value: 'masonry',
      label: 'Masonry (archived)',
    });
    expect(tradeOptions(trades, 'tiling')).toHaveLength(2);
    expect(tradeOptions([], 'gone').at(-1)).toEqual({ value: 'gone', label: 'gone (archived)' });
  });

  it('names a trade by its code when it is not listed', () => {
    const names = new Map([['tiling', 'Tiling']]);
    expect(tradeNameOf(names, 'tiling')).toBe('Tiling');
    expect(tradeNameOf(names, 'masonry')).toBe('masonry');
  });
});

describe('trade messages', () => {
  it('puts refusals and notices in words', () => {
    expect(tradeError('CONFLICT')).toBe('trade_taken');
    expect(tradeError('FORBIDDEN')).toBe('trades_forbidden');
    expect(tradeError('TRADE_INVALID')).toBe('TRADE_INVALID');
    for (const code of [
      'trade_taken',
      'trades_forbidden',
      'TRADE_INVALID',
      'trade_code',
      'trade_name',
      'trade_description',
      'position',
      'classify_choice',
      'classify_note',
      'classify_forbidden',
    ]) {
      expect(errorText(code), code).not.toBe('That did not work; try again.');
    }
    expect(noticeText('trade_created')).toMatch(/Only GST-registered vendors/);
    expect(noticeText('trade_archived')).toMatch(/keep it; nobody new can pick it/);
    expect(noticeText('trade_classified')).toMatch(/audit/);
  });
});
