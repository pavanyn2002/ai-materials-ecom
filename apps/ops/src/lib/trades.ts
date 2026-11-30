// Trades as Ops keep them (docs/design/services-and-pages.md §1 S1, S2, §4): who may do a line of
// work. The add, edit and classify forms' reading, the list's rows, the pickers that offer only
// active trades, and the API's refusals as codes. Pure: unit-tested.
import type { SelectOption, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { moment } from './orders';

export type Trade =
  CoreApiPaths['/admin/network/trades']['get']['responses'][200]['content']['application/json']['trades'][number];
export type TradeStatus = Trade['status'];
/** A trade as the public list gives it: active ones only, without the flag. */
export type PublicTrade =
  CoreApiPaths['/v1/network/trades']['get']['responses'][200]['content']['application/json']['trades'][number];

/** core-api's limits on a trade (network/routes-trades.ts). */
export const TRADE_CODE = /^[a-z][a-z0-9_]{1,39}$/;
export const MAX_TRADE_NAME = 60;
export const MAX_TRADE_DESCRIPTION = 300;
export const MIN_CLASSIFY_NOTE = 10;
export const MAX_CLASSIFY_NOTE = 500;
/** The highest order a trade, service or work item takes. */
export const MAX_POSITION = 10_000;

export type Read<T> = { ok: true; body: T } | { ok: false; error: string };

export const TRADE_STATUS: Record<TradeStatus, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  archived: { label: 'Archived', tone: 'neutral' },
};

export const isTradeStatus = (value: string): value is TradeStatus =>
  Object.hasOwn(TRADE_STATUS, value);

/** An order typed in a form: undefined when empty, null when not a whole number 0–10,000. */
export function readPosition(raw: string): number | null | undefined {
  const value = raw.trim();
  if (value === '') return undefined;
  if (!/^\d{1,5}$/.test(value)) return null;
  const position = Number(value);
  return position <= MAX_POSITION ? position : null;
}

export interface TradeFields {
  name: string;
  description: string;
  position: string;
}

export interface TradeChange {
  name: string;
  description: string | null;
  position?: number;
}

/** The edit form: a name of 2–60 characters, an optional description, an optional order. */
export function readTradeChange(fields: TradeFields): Read<TradeChange> {
  const name = fields.name.trim();
  if (name.length < 2 || name.length > MAX_TRADE_NAME) return { ok: false, error: 'trade_name' };
  const description = fields.description.trim();
  if (description.length > MAX_TRADE_DESCRIPTION) {
    return { ok: false, error: 'trade_description' };
  }
  const position = readPosition(fields.position);
  if (position === null) return { ok: false, error: 'position' };
  return {
    ok: true,
    body: {
      name,
      description: description || null,
      ...(position === undefined ? {} : { position }),
    },
  };
}

/** The add form: the edit form's fields and a code that never changes (S1). */
export function readNewTrade(
  fields: TradeFields & { code: string },
): Read<TradeChange & { code: string }> {
  const code = fields.code.trim();
  if (!TRADE_CODE.test(code)) return { ok: false, error: 'trade_code' };
  const change = readTradeChange(fields);
  return change.ok ? { ok: true, body: { code, ...change.body } } : change;
}

/** The classify form (S2): yes or no, and the GST reading behind it in 10–500 characters. */
export function readClassification(fields: {
  houseKeeping: string;
  note: string;
}): Read<{ houseKeeping: boolean; note: string }> {
  if (fields.houseKeeping !== 'yes' && fields.houseKeeping !== 'no') {
    return { ok: false, error: 'classify_choice' };
  }
  const note = fields.note.trim();
  if (note.length < MIN_CLASSIFY_NOTE || note.length > MAX_CLASSIFY_NOTE) {
    return { ok: false, error: 'classify_note' };
  }
  return { ok: true, body: { houseKeeping: fields.houseKeeping === 'yes', note } };
}

export interface TradeRow {
  code: string;
  name: string;
  description: string | null;
  status: TradeStatus;
  statusLabel: string;
  tone: Tone;
  /** Whether a vendor without GST registration may take it, in words. */
  houseKeeping: string;
  note: string | null;
  position: number;
  updated: string;
}

export function tradeRow(trade: Trade): TradeRow {
  const status = TRADE_STATUS[trade.status];
  return {
    code: trade.code,
    name: trade.name,
    description: trade.description,
    status: trade.status,
    statusLabel: status.label,
    tone: status.tone,
    houseKeeping: trade.houseKeeping
      ? 'Yes: unregistered vendors may take it'
      : 'No: GST-registered only',
    note: trade.classifiedNote,
    position: trade.position,
    updated: moment(trade.updatedAt),
  };
}

/** A trade's name by code; one no longer listed reads as its code. */
export const tradeNameOf = (names: ReadonlyMap<string, string>, code: string): string =>
  names.get(code) ?? code;

/**
 * The trades a service may pick: the active ones in Ops' order, and the one it already has even
 * when archived since (it keeps it, S1), marked so.
 */
export function tradeOptions(
  trades: readonly Pick<Trade, 'code' | 'name' | 'status'>[],
  current?: string,
): SelectOption[] {
  const options = trades
    .filter((t) => t.status === 'active')
    .map((t) => ({ value: t.code, label: t.name }));
  if (current && !options.some((o) => o.value === current)) {
    const held = trades.find((t) => t.code === current);
    options.push({ value: current, label: `${held?.name ?? current} (archived)` });
  }
  return options;
}

/** A trade refusal from core-api as a message code. */
export function tradeError(code: string): string {
  if (code === 'CONFLICT') return 'trade_taken';
  if (code === 'FORBIDDEN') return 'trades_forbidden';
  return code;
}
