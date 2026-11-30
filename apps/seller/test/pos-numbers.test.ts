// The tablet's numbers (seller-pos.md P1, P2, U8): blocks used in order, oldest first, in the
// bill's year; the server's view only ever moves a block forward; a refill under 20 left.
import { describe, expect, it } from 'vitest';
import {
  foreignBlocks,
  mergeBlocks,
  numbersLeft,
  takeNumber,
  wantsBlock,
  type LocalBlock,
  type ServerBlock,
} from '../src/lib/pos-numbers';

const server = (over: Partial<ServerBlock> = {}): ServerBlock => ({
  id: 'pnb_1',
  financialYear: '2026-27',
  prefix: 'KBS',
  firstNumber: 1,
  lastNumber: 10,
  highestSynced: null,
  createdAt: '2026-10-13T06:00:00.000Z',
  ...over,
});

describe('blocks on the tablet', () => {
  it('merge the server’s open blocks without ever going back', () => {
    const fresh = mergeBlocks(
      [],
      [
        server(),
        server({
          id: 'pnb_2',
          firstNumber: 11,
          lastNumber: 20,
          createdAt: '2026-10-13T07:00:00.000Z',
        }),
      ],
      ['pnb_1', 'pnb_2'],
    );
    expect(fresh.map((b) => [b.id, b.next])).toEqual([
      ['pnb_1', 1],
      ['pnb_2', 11],
    ]);
    const used: LocalBlock[] = [{ ...fresh[0]!, next: 6 }, fresh[1]!];
    // The server saw up to 3: the tablet keeps its own 6. It saw up to 8: the tablet moves to 9.
    expect(mergeBlocks(used, [server({ highestSynced: 3 })])[0]!.next).toBe(6);
    expect(mergeBlocks(used, [server({ highestSynced: 8 })])[0]!.next).toBe(9);
    // A block the server closed (used or voided) is gone.
    expect(mergeBlocks(used, [])).toEqual([]);
  });

  it('never bill from an open block this tablet did not draw (P1, §7)', () => {
    // Another browser opened this device, or this one lost its storage: pnb_1's numbers may be
    // on bills this tablet never saw, so it is left for an owner to close.
    const other = server({ highestSynced: 4 });
    const mine = server({ id: 'pnb_2', firstNumber: 11, lastNumber: 20 });
    const merged = mergeBlocks([], [other, mine], ['pnb_2']);
    expect(merged.map((b) => [b.id, b.next])).toEqual([['pnb_2', 11]]);
    expect(foreignBlocks(merged, [other, mine]).map((b) => b.id)).toEqual(['pnb_1']);
    // Held from then on without being named again.
    expect(mergeBlocks(merged, [other, mine]).map((b) => b.id)).toEqual(['pnb_2']);
    expect(takeNumber(mergeBlocks([], [other]), '2026-27')).toBeNull();
  });

  it('take numbers in order, oldest block first, in the bill’s year only', () => {
    let blocks = mergeBlocks(
      [],
      [
        server({
          id: 'pnb_2',
          firstNumber: 11,
          lastNumber: 12,
          createdAt: '2026-10-13T07:00:00.000Z',
        }),
        server({ lastNumber: 2 }),
      ],
      ['pnb_1', 'pnb_2'],
    );
    const numbers: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const taken = takeNumber(blocks, '2026-27')!;
      numbers.push(taken.number);
      blocks = taken.blocks;
    }
    expect(numbers).toEqual([
      'KBS/2627/000001',
      'KBS/2627/000002',
      'KBS/2627/000011',
      'KBS/2627/000012',
    ]);
    expect(takeNumber(blocks, '2026-27')).toBeNull();
    expect(takeNumber(mergeBlocks([], [server()], ['pnb_1']), '2027-28')).toBeNull();
  });

  it('ask for a block under 20 numbers left, while fewer than two are usable', () => {
    const one = mergeBlocks([], [server({ lastNumber: 50 })], ['pnb_1']);
    expect(numbersLeft(one, '2026-27')).toBe(50);
    expect(wantsBlock(one, '2026-27')).toBe(false);
    const low = [{ ...one[0]!, next: 40 }];
    expect(numbersLeft(low, '2026-27')).toBe(11);
    expect(wantsBlock(low, '2026-27')).toBe(true);
    const two = [...low, { ...low[0]!, id: 'pnb_2', next: 45 }];
    expect(wantsBlock(two, '2026-27')).toBe(false);
    expect(numbersLeft(low, '2027-28')).toBe(0);
    expect(wantsBlock([], '2026-27')).toBe(true);
  });
});
