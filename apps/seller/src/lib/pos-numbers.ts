// The tablet's numbers (docs/design/seller-pos.md P1, P2, U8): the blocks core-api gave this
// device, used in order, oldest first, in the bill's financial year only. The tablet keeps the
// next number of each block itself, so bills made with no signal keep the series gap-free; the
// server's view (the highest number synced) only ever moves it forward. Pure.
import { billNumber } from './pos-bill';

/** A block as core-api answers it. */
export interface ServerBlock {
  id: string;
  financialYear: string;
  prefix: string;
  firstNumber: number;
  lastNumber: number;
  highestSynced: number | null;
  createdAt: string;
}

/** A block as the tablet keeps it: with the next number it will use. */
export interface LocalBlock {
  id: string;
  financialYear: string;
  prefix: string;
  firstNumber: number;
  lastNumber: number;
  next: number;
  createdAt: string;
}

/** Ask for a new block once fewer than this many numbers are left (Q3). */
export const REFILL_BELOW = 20;
export const MAX_OPEN_BLOCKS = 2;

/**
 * The server's open blocks merged into the tablet's: a block the tablet knows keeps its own next
 * number unless the server has seen a later one; a block this tablet just drew (`drawn`) starts
 * after what was synced; a block the server closed is dropped (its numbers are used or voided).
 * Any other open block is not this tablet's to bill from (P1, §7): another browser opened this
 * device, or this one lost its storage, and its numbers may be on bills this tablet never saw.
 * An owner closes it.
 */
export function mergeBlocks(
  local: readonly LocalBlock[],
  server: readonly ServerBlock[],
  drawn: readonly string[] = [],
): LocalBlock[] {
  return server
    .filter((s) => drawn.includes(s.id) || local.some((l) => l.id === s.id))
    .map((s) => {
      const known = local.find((l) => l.id === s.id);
      const after = s.highestSynced === null ? s.firstNumber : s.highestSynced + 1;
      return {
        id: s.id,
        financialYear: s.financialYear,
        prefix: s.prefix,
        firstNumber: s.firstNumber,
        lastNumber: s.lastNumber,
        next: Math.max(known?.next ?? s.firstNumber, after),
        createdAt: s.createdAt,
      };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.firstNumber - b.firstNumber);
}

/** The server's open blocks this tablet does not hold: an owner closes them (§7). */
export const foreignBlocks = (
  merged: readonly LocalBlock[],
  server: readonly ServerBlock[],
): ServerBlock[] => server.filter((s) => !merged.some((l) => l.id === s.id));

const usable = (b: LocalBlock, fy: string) => b.financialYear === fy && b.next <= b.lastNumber;

/** Numbers left this financial year. */
export const numbersLeft = (blocks: readonly LocalBlock[], fy: string): number =>
  blocks
    .filter((b) => b.financialYear === fy)
    .reduce((acc, b) => acc + Math.max(0, b.lastNumber - b.next + 1), 0);

/** Whether to ask core-api for another block now. */
export const wantsBlock = (blocks: readonly LocalBlock[], fy: string): boolean =>
  numbersLeft(blocks, fy) < REFILL_BELOW &&
  blocks.filter((b) => usable(b, fy)).length < MAX_OPEN_BLOCKS;

/** The next number in the oldest usable block of the year, and the blocks after taking it. */
export function takeNumber(
  blocks: readonly LocalBlock[],
  fy: string,
): { number: string; blockId: string; blocks: LocalBlock[] } | null {
  const block = blocks.find((b) => usable(b, fy));
  if (!block) return null;
  return {
    number: billNumber(block.prefix, block.financialYear, block.next),
    blockId: block.id,
    blocks: blocks.map((b) => (b.id === block.id ? { ...b, next: b.next + 1 } : b)),
  };
}
