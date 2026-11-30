// Identity, Payments and Comms as data-rights parts (docs/design/data-rights.md §6), in memory:
// what each holds per person, open business, a switch to make one fail, and the order of erasures.
import type { ErasureBlocker, PersonalRecords } from '@platform/contracts/data-rights';
import { AppError } from '@platform/kernel';
import type { PersonalDataPart } from '../src/modules/privacy';

export interface FakePart extends PersonalDataPart {
  records: Map<string, PersonalRecords>;
  open: Map<string, ErasureBlocker[]>;
  /** Fail every call while set (a service down). */
  down: boolean;
  /** Fail only erasures while set (down after the blockers check passed). */
  eraseDown: boolean;
  calls: number;
}

/** Erasures as they happened, across every fake part: `part:userId`. */
export const erasures: string[] = [];

export function fakePart(name: string): FakePart {
  const fail = (part: FakePart) => {
    part.calls += 1;
    if (part.down) throw new AppError('UPSTREAM_UNAVAILABLE', 503, `${name} is down.`);
  };
  const part: FakePart = {
    name,
    records: new Map(),
    open: new Map(),
    down: false,
    eraseDown: false,
    calls: 0,
    async export(userId) {
      fail(part);
      return part.records.get(userId) ?? {};
    },
    async blockers(userId) {
      fail(part);
      return part.open.get(userId) ?? [];
    },
    async erase(userId) {
      fail(part);
      if (part.eraseDown) throw new AppError('UPSTREAM_UNAVAILABLE', 503, `${name} is down.`);
      erasures.push(`${name}:${userId}`);
      const had = part.records.get(userId);
      part.records.delete(userId);
      return {
        deleted: { rows: had ? Object.values(had).flat().length : 0 },
        detached: {},
        held: [],
      };
    },
  };
  return part;
}

export function fakeServiceParts() {
  const payments = fakePart('payments');
  const comms = fakePart('comms');
  const identity = fakePart('identity');
  return {
    payments,
    comms,
    identity,
    /** In erasure order: Identity last (I6). */
    all: [payments, comms, identity] as FakePart[],
    reset() {
      for (const part of [payments, comms, identity]) {
        part.records.clear();
        part.open.clear();
        part.down = false;
        part.eraseDown = false;
        part.calls = 0;
      }
      erasures.length = 0;
    },
  };
}
