// A list core-api cuts at its cap says so only when it came back full.
import { describe, expect, it } from 'vitest';
import { isFull, LIST_CAP } from '../src/lib/account/list-caps';

describe('a capped list', () => {
  it('is full only at its cap', () => {
    expect(isFull(0, LIST_CAP.checkouts)).toBe(false);
    expect(isFull(LIST_CAP.checkouts - 1, LIST_CAP.checkouts)).toBe(false);
    expect(isFull(LIST_CAP.checkouts, LIST_CAP.checkouts)).toBe(true);
    expect(isFull(LIST_CAP.projects, LIST_CAP.projects)).toBe(true);
  });
});
