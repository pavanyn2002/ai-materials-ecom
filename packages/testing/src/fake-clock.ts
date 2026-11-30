import type { Clock } from '@platform/kernel';

export interface FakeClock extends Clock {
  advance(ms: number): void;
  set(at: Date): void;
}

/** A clock tests can move forward, e.g. to pass an auto-release time. */
export function fakeClock(start: Date = new Date('2026-04-01T00:00:00.000Z')): FakeClock {
  let time = start.getTime();
  return {
    now: () => new Date(time),
    advance: (ms) => {
      time += ms;
    },
    set: (at) => {
      time = at.getTime();
    },
  };
}
