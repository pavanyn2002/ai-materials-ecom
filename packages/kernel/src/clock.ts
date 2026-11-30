// Time is injected, never read from `new Date()` in domain code, so tests can control it.
export interface Clock {
  now(): Date;
  /**
   * The real time, when `now` may be moved: staging's fixed-clock hook (ADR-0021) moves `now`
   * inside a request; what records that something happened (the audit log, the outbox) reads this.
   */
  wallNow?(): Date;
}

/** When something happened, for the audit log and the outbox: never a moved time. */
export const wallTime = (clock: Clock): Date => clock.wallNow?.() ?? clock.now();

export const systemClock: Clock = { now: () => new Date() };

export function fixedClock(at: Date): Clock {
  const time = at.getTime();
  return { now: () => new Date(time) };
}

const IST_OFFSET_MS = 330 * 60_000;

/** Indian financial year (1 April to 31 March, India Standard Time), e.g. `2026-27`. */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The India Standard Time calendar date of an instant, `YYYY-MM-DD`. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The India Standard Time hour of an instant, 0–23. */
export function istHour(at: Date): number {
  return new Date(at.getTime() + IST_OFFSET_MS).getUTCHours();
}
