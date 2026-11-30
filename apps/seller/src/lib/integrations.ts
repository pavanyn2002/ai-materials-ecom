// What Seller Hub's integration pages share (docs/design/seller-api.md §4): API key scopes and
// states in words, webhook events and delivery states, the Tally export's period and the stock
// summary file read as text (Tally writes UTF-16 by default), and each stock connector's last runs
// in words (offers.md §3.1, TD-08b). Pure, so the pages and tests share it.
import type { StockSyncView } from './types';

export const API_KEY_SCOPES = [
  'offers:read',
  'stock:write',
  'prices:write',
  'orders:read',
  'orders:write',
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  'offers:read': 'Read offers and stock',
  'stock:write': 'Set stock on hand',
  'prices:write': 'Set prices and MRP',
  'orders:read': 'Read orders',
  'orders:write': 'Accept orders',
};

export const scopeLabel = (scope: string): string => SCOPE_LABELS[scope as ApiKeyScope] ?? scope;

/** Scopes ticked on a form, known ones only, each once. */
export function scopesFrom(form: FormData): ApiKeyScope[] {
  const ticked = new Set(form.getAll('scopes').map(String));
  return API_KEY_SCOPES.filter((s) => ticked.has(s));
}

export type Tone = 'done' | 'waiting' | 'problem' | 'muted';

export const KEY_STATES: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Working', tone: 'done' },
  ending: { label: 'Rotated: ends soon', tone: 'waiting' },
  ended: { label: 'Ended', tone: 'muted' },
  revoked: { label: 'Revoked', tone: 'problem' },
};

export const WEBHOOK_EVENTS = [
  'order.created',
  'order.accepted',
  'order.dispatched',
  'order.delivered',
  'order.cancelled',
  'return.requested',
  'refund.started',
  'payout.released',
  'payout.settled',
  'payout.failed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const EVENT_LABELS: Record<WebhookEvent | 'ping', string> = {
  'order.created': 'An order is paid and waits for you',
  'order.accepted': 'An order is accepted',
  'order.dispatched': 'An order leaves you',
  'order.delivered': 'An order is delivered',
  'order.cancelled': 'An order is cancelled',
  'return.requested': 'A buyer asks to return goods',
  'refund.started': 'A refund is on its way to the buyer',
  'payout.released': 'An order’s money is released to you',
  'payout.settled': 'A payout reaches your bank',
  'payout.failed': 'A payout failed',
  ping: 'Test',
};

export const eventLabel = (type: string): string =>
  EVENT_LABELS[type as WebhookEvent | 'ping'] ?? type;

export function eventsFrom(form: FormData): WebhookEvent[] {
  const ticked = new Set(form.getAll('events').map(String));
  return WEBHOOK_EVENTS.filter((e) => ticked.has(e));
}

export const DELIVERY_STATES: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Trying', tone: 'waiting' },
  delivered: { label: 'Delivered', tone: 'done' },
  dead: { label: 'Gave up', tone: 'problem' },
};

/** Why an attempt failed, in words; the receiver's own status code otherwise. */
export function attemptError(error: string | null, statusCode: number | null): string | null {
  if (!error) return null;
  const words: Record<string, string> = {
    timeout: 'No answer within 10 seconds',
    refused_address: 'The address is not a public internet address',
    dns_failed: 'The name did not resolve',
    connection_failed: 'Could not connect',
    tls_failed: 'The https certificate was not accepted',
    invalid_url: 'The address is not a valid https URL',
    endpoint_disabled: 'The endpoint was turned off',
  };
  if (words[error]) return words[error];
  return statusCode ? `Answered HTTP ${statusCode}` : error;
}

/** What a create or rotate answered: the secret is shown in this answer only (K1, W2). */
export interface IssuedState {
  error: string | null;
  /** The key's token or the endpoint's signing secret. */
  secret: string | null;
  /** What it belongs to: the key's or endpoint's id. */
  id: string | null;
}
export const NOT_ISSUED: IssuedState = { error: null, secret: null, id: null };

/** The Tally export's default period: the previous calendar month (IST). */
export function lastMonth(today: string): { from: string; to: string } {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const y = month === 1 ? year - 1 : year;
  const m = month === 1 ? 12 : month - 1;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(days).padStart(2, '0')}` };
}

export const EXPORT_PARTS = ['sales', 'counter', 'deductions', 'payouts'] as const;
export const EXPORT_PART_LABELS: Record<(typeof EXPORT_PARTS)[number], string> = {
  sales: 'Marketplace sales (your tax invoices)',
  counter: 'Counter bills and credit notes',
  deductions: 'Commission, TDS and TCS on releases',
  payouts: 'Payouts received',
};

/**
 * A stock summary file as text: Tally writes UTF-16 (with a byte-order mark) unless told
 * otherwise; UTF-8 with or without a mark otherwise. A UTF-16 file without a mark is recognised
 * by its zero bytes.
 */
export function decodeTallyFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  const sample = bytes.subarray(0, 200);
  let zeroOdd = 0;
  let zeroEven = 0;
  sample.forEach((b, i) => {
    if (b === 0) {
      if (i % 2 === 1) zeroOdd += 1;
      else zeroEven += 1;
    }
  });
  if (sample.length >= 4 && zeroOdd > sample.length / 4)
    return new TextDecoder('utf-16le').decode(bytes);
  if (sample.length >= 4 && zeroEven > sample.length / 4)
    return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/** XML or CSV, by the file's name, then by its first character. */
export function tallyFormatOf(name: string, text: string): 'xml' | 'csv' {
  if (/\.xml$/i.test(name)) return 'xml';
  if (/\.(csv|txt)$/i.test(name)) return 'csv';
  return text.trimStart().startsWith('<') ? 'xml' : 'csv';
}

/** At most 2 MB of text, as core-api reads. */
export const MAX_IMPORT_BYTES = 6 * 1024 * 1024;
export const MAX_IMPORT_CHARS = 2 * 1024 * 1024;

/** The stock connectors whose runs core-api records (offers.md §3.1, TD-08a), in its order. */
export type Connector = StockSyncView['connector'];

export const CONNECTOR_LABELS: Record<Connector, string> = {
  api: 'Seller API',
  tally: 'Tally stock summary',
  file: 'Offer file',
  pos: 'Counter tablets',
};

/**
 * A connector's last run in words (TD-08b): never used, working (its last run was clean), or
 * failing since its last clean run. A count older than the offer's is the rule working, not a
 * failure, so a clean run may still have kept old counts out.
 */
export function syncState(sync: StockSyncView): { tone: Tone; label: string } {
  if (sync.lastSuccessAt === null && sync.lastFailureAt === null) {
    return { tone: 'muted', label: 'Not used yet' };
  }
  if (sync.failures > 0) {
    return {
      tone: 'problem',
      label: sync.failures === 1 ? 'Last run failed' : `${sync.failures} runs failed in a row`,
    };
  }
  return { tone: 'done', label: 'Working' };
}

const FAILURE_WORDS: Record<string, string> = {
  NOT_FOUND: 'An offer or pickup address it named is not yours or no longer exists',
  OFFER_INVALID: 'An offer’s terms were refused',
  OFFER_BUSY: 'An offer was busy with a sale; send it again',
  sku_unknown: 'A SKU is not in the catalogue',
  FILE_INVALID: 'The file could not be read',
  SYNC_FILE_INVALID: 'The file’s columns are not the offer file’s',
  NUMBER_NOT_ISSUED: 'A counter bill’s number was not issued to that tablet',
};

/** Why the last failed run failed, in words; its code when we have none. */
export const failureText = (code: string | null): string | null =>
  code === null ? null : (FAILURE_WORDS[code] ?? code);
