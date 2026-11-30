import { describe, expect, it } from 'vitest';
import {
  AppError,
  ErrorEnvelope,
  err,
  financialYear,
  fixedClock,
  idSchema,
  isAppError,
  maskPii,
  normaliseContact,
  isId,
  newId,
  ok,
  stateMachine,
  systemClock,
  wallTime,
} from '../src/index';

describe('ids', () => {
  it('creates prefixed ULIDs that sort by creation time', () => {
    const a = newId('usr');
    const b = newId('usr');
    expect(a).toMatch(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });

  it('checks prefix and shape', () => {
    expect(isId('usr', newId('usr'))).toBe(true);
    expect(isId('usr', newId('org'))).toBe(false);
    expect(isId('usr', 'usr_123')).toBe(false);
    expect(isId('usr', 42)).toBe(false);
  });

  it('provides a zod schema per prefix', () => {
    expect(idSchema('org').safeParse(newId('org')).success).toBe(true);
    expect(idSchema('org').safeParse(newId('usr')).success).toBe(false);
  });
});

describe('result', () => {
  it('wraps values and errors', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('NOPE')).toEqual({ ok: false, error: 'NOPE' });
  });
});

describe('errors', () => {
  it('carries a code, an HTTP status and safe details', () => {
    const e = new AppError('HOLD_DISPUTED', 409, 'Hold is disputed', { holdId: 'hold_1' });
    expect(isAppError(e)).toBe(true);
    expect(e.statusCode).toBe(409);
    expect(isAppError(new Error('x'))).toBe(false);
    expect(e.toEnvelope('req_1')).toEqual({
      error: {
        code: 'HOLD_DISPUTED',
        message: 'Hold is disputed',
        details: { holdId: 'hold_1' },
        requestId: 'req_1',
      },
    });
  });

  it('rejects status codes outside 4xx/5xx and malformed codes', () => {
    expect(() => new AppError('X', 200, 'nope')).toThrow(/status/);
    expect(() => new AppError('lower_case', 400, 'nope')).toThrow(/code/);
  });

  it('exposes a schema for the error envelope', () => {
    const envelope = new AppError('NOT_FOUND', 404, 'Not found').toEnvelope('req_2');
    expect(ErrorEnvelope.parse(envelope)).toEqual(envelope);
  });
});

describe('stateMachine', () => {
  const hold = stateMachine('hold', {
    requested: ['held', 'void'],
    held: ['releasing', 'refunding'],
    releasing: ['released'],
    refunding: ['refunded'],
    released: [],
    refunded: [],
    void: [],
  });

  it('allows declared transitions', () => {
    expect(hold.can('requested', 'held')).toBe(true);
    expect(() => hold.assert('held', 'releasing')).not.toThrow();
  });

  it('rejects undeclared transitions with INVALID_TRANSITION (409)', () => {
    expect(hold.can('released', 'held')).toBe(false);
    try {
      hold.assert('released', 'held');
      expect.unreachable();
    } catch (e) {
      expect(isAppError(e) && e.code).toBe('INVALID_TRANSITION');
      expect(isAppError(e) && e.status).toBe(409);
      expect(isAppError(e) && e.details).toEqual({ machine: 'hold', from: 'released', to: 'held' });
    }
  });

  it('rejects a definition that targets an undeclared state', () => {
    expect(() => stateMachine('bad', { a: ['b'] } as never)).toThrow(/undeclared state "b"/);
  });
});

describe('clock and financial year', () => {
  it('fixed clock returns the same instant', () => {
    const clock = fixedClock(new Date('2026-04-01T00:00:00Z'));
    expect(clock.now().toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(systemClock.now()).toBeInstanceOf(Date);
  });

  it('dates what happened at the real time, even when a clock is moved', () => {
    const real = new Date('2026-04-01T00:00:00Z');
    const moved = { now: () => new Date('2027-01-01T00:00:00Z'), wallNow: () => real };
    expect(wallTime(moved)).toEqual(real);
    expect(wallTime(fixedClock(real))).toEqual(real);
  });

  it('uses India time and 1 April boundaries', () => {
    // 31 Mar 2026 18:29 UTC = 31 Mar 23:59 IST -> FY 2025-26
    expect(financialYear(new Date('2026-03-31T18:29:59Z'))).toBe('2025-26');
    // 31 Mar 2026 18:30 UTC = 1 Apr 00:00 IST -> FY 2026-27
    expect(financialYear(new Date('2026-03-31T18:30:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2099-12-31T00:00:00Z'))).toBe('2099-00');
  });
});

describe('maskPii', () => {
  it('masks sensitive keys at any depth, including inside arrays, without mutating', () => {
    const input = {
      userId: 'usr_1',
      phone: '+919900000000',
      contacts: [{ email: 'a@b.in', role: 'owner' }],
      at: new Date('2026-01-01T00:00:00Z'),
      nested: { deeper: { gstin: 'X', keep: 1 } },
    };
    const masked = maskPii(input);
    expect(masked).toEqual({
      userId: 'usr_1',
      phone: '[redacted]',
      contacts: [{ email: '[redacted]', role: 'owner' }],
      at: new Date('2026-01-01T00:00:00Z'),
      nested: { deeper: { gstin: '[redacted]', keep: 1 } },
    });
    expect(input.phone).toBe('+919900000000');
  });

  it("masks a business's legal name and the free text a delivery carries (R1-52)", () => {
    const masked = maskPii({
      legalName: 'Ravi Kumar',
      kind: 'vendor',
      delivery: { receivedBy: 'Asha (site supervisor)', siteNote: 'Third floor, use the lift' },
    });
    expect(masked).toEqual({
      legalName: '[redacted]',
      kind: 'vendor',
      delivery: { receivedBy: '[redacted]', siteNote: '[redacted]' },
    });
  });
});

describe('normaliseContact', () => {
  it('normalises Indian numbers and emails, and rejects bad input', () => {
    expect(normaliseContact('phone', '99000 00000')).toBe('+919900000000');
    expect(normaliseContact('phone', '123')).toBeNull();
    expect(normaliseContact('email', ' A@B.in ')).toBe('a@b.in');
    expect(normaliseContact('email', 'nope')).toBeNull();
  });
});
