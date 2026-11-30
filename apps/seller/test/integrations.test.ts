// Seller Hub's integration pages' rules (docs/design/seller-api.md §4, §6.4): scopes and events
// read from a form, states and attempt errors in words, the export's default period, Tally's
// stock summary file read as text whatever its encoding, and each stock connector's last runs in
// words (offers.md §3.1, TD-08b).
import { describe, expect, it } from 'vitest';
import {
  API_KEY_SCOPES,
  attemptError,
  CONNECTOR_LABELS,
  decodeTallyFile,
  DELIVERY_STATES,
  eventLabel,
  eventsFrom,
  failureText,
  KEY_STATES,
  lastMonth,
  scopeLabel,
  scopesFrom,
  syncState,
  tallyFormatOf,
  WEBHOOK_EVENTS,
} from '../src/lib/integrations';
import { ERRORS, NOTICES } from '../src/lib/messages';

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
};

describe('keys and events from a form', () => {
  it('keeps known scopes once, in their order', () => {
    expect(
      scopesFrom(
        form([
          ['scopes', 'orders:read'],
          ['scopes', 'offers:read'],
          ['scopes', 'orders:read'],
          ['scopes', 'admin:everything'],
        ]),
      ),
    ).toEqual(['offers:read', 'orders:read']);
    expect(scopesFrom(form([]))).toEqual([]);
    expect(API_KEY_SCOPES.map(scopeLabel)).not.toContain(undefined);
    expect(scopeLabel('unknown:scope')).toBe('unknown:scope');
  });

  it('keeps known events once', () => {
    expect(
      eventsFrom(
        form([
          ['events', 'payout.settled'],
          ['events', 'order.created'],
          ['events', 'order.deleted'],
        ]),
      ),
    ).toEqual(['order.created', 'payout.settled']);
    expect(WEBHOOK_EVENTS.map(eventLabel).every((l) => !l.includes('.'))).toBe(true);
    expect(eventLabel('ping')).toBe('Test');
  });
});

describe('words for states', () => {
  it('names every key state and delivery state', () => {
    for (const state of ['active', 'ending', 'ended', 'revoked']) {
      expect(KEY_STATES[state]?.label).toBeTruthy();
    }
    for (const state of ['pending', 'delivered', 'dead']) {
      expect(DELIVERY_STATES[state]?.label).toBeTruthy();
    }
  });

  it('says why an attempt failed', () => {
    expect(attemptError(null, 200)).toBeNull();
    expect(attemptError('timeout', null)).toBe('No answer within 10 seconds');
    expect(attemptError('http_503', 503)).toBe('Answered HTTP 503');
    expect(attemptError('something_new', null)).toBe('something_new');
  });

  it('has words for the API’s codes and the pages’ notices', () => {
    for (const code of [
      'URL_REFUSED',
      'TOO_MANY_KEYS',
      'TOO_MANY_ENDPOINTS',
      'FILE_INVALID',
      'IMPORT_EXPIRED',
      'EXPORT_TOO_LARGE',
      'scopes_none',
      'events_none',
      'file_missing',
    ]) {
      expect(ERRORS[code], code).toBeTruthy();
    }
    for (const notice of ['key_revoked', 'webhook_tested', 'webhook_replayed', 'tally_saved']) {
      expect(NOTICES[notice as keyof typeof NOTICES], notice).toBeTruthy();
    }
  });
});

describe('the Tally export’s period and file', () => {
  it('defaults to the previous month', () => {
    expect(lastMonth('2026-10-24')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(lastMonth('2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(lastMonth('2024-03-01')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('reads UTF-16 with or without a mark, and UTF-8 with or without one', () => {
    const text = '<ENVELOPE><DSPDISPNAME>TILE-600-GRY</DSPDISPNAME></ENVELOPE>';
    const le = new Uint8Array([0xff, 0xfe, ...Buffer.from(text, 'utf16le')]);
    const be = new Uint8Array([0xfe, 0xff, ...Buffer.from(text, 'utf16le').swap16()]);
    const bare = new Uint8Array(Buffer.from(text, 'utf16le'));
    const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(`${text}₹`, 'utf8')]);
    expect(decodeTallyFile(le)).toBe(text);
    expect(decodeTallyFile(be)).toBe(text);
    expect(decodeTallyFile(bare)).toBe(text);
    expect(decodeTallyFile(utf8)).toBe(`${text}₹`);
    expect(decodeTallyFile(new Uint8Array(Buffer.from('Particulars,Quantity')))).toBe(
      'Particulars,Quantity',
    );
  });

  it('tells XML from CSV by name, then by content', () => {
    expect(tallyFormatOf('summary.XML', 'Particulars')).toBe('xml');
    expect(tallyFormatOf('summary.csv', '<x/>')).toBe('csv');
    expect(tallyFormatOf('summary', '  <ENVELOPE/>')).toBe('xml');
    expect(tallyFormatOf('summary', 'Particulars,Quantity')).toBe('csv');
  });
});

describe('stock connectors’ last runs (TD-08b)', () => {
  const AT = '2026-11-07T06:00:00.000Z';
  const sync = (over: object = {}) => ({
    connector: 'api' as const,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastFailureCode: null,
    failures: 0,
    ...over,
  });

  it('says never used, working, or failing since the last clean run', () => {
    expect(syncState(sync())).toEqual({ tone: 'muted', label: 'Not used yet' });
    expect(syncState(sync({ lastSuccessAt: AT }))).toEqual({ tone: 'done', label: 'Working' });
    // A clean run after a failure: working again; the failure stays shown for its date.
    expect(syncState(sync({ lastSuccessAt: AT, lastFailureAt: AT })).label).toBe('Working');
    expect(syncState(sync({ lastFailureAt: AT, failures: 1 }))).toEqual({
      tone: 'problem',
      label: 'Last run failed',
    });
    expect(syncState(sync({ lastFailureAt: AT, failures: 3 })).label).toBe(
      '3 runs failed in a row',
    );
  });

  it('names every connector and says why a run failed, its code when unknown', () => {
    expect(Object.keys(CONNECTOR_LABELS).sort()).toEqual(['api', 'file', 'pos', 'tally']);
    expect(failureText('sku_unknown')).toBe('A SKU is not in the catalogue');
    expect(failureText('SOMETHING_NEW')).toBe('SOMETHING_NEW');
    expect(failureText(null)).toBeNull();
  });
});
