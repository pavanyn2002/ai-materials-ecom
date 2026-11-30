// Moodboard state in `web` (docs/design/storefront.md §2, SF7): the guest board's cookie, saving
// and removing on it, and its move into the account at sign-in: once, by its reference, and kept
// for another try when core-api cannot take it.
import { describe, expect, it, vi } from 'vitest';
import {
  addGuestItem,
  boardName,
  boardNotice,
  decodeGuestBoard,
  encodeGuestBoard,
  guestImport,
  MAX_GUEST_ITEMS,
  moveGuest,
  removeGuestItem,
  type GuestBoard,
} from '../src/lib/storefront/boards';

const REF = '8d0f4a52-91a3-4c3e-9b56-2f2d64f1c7aa';
const board: GuestBoard = {
  ref: REF,
  items: [
    { slug: 'statuario-600', sku: 'KAJ-STAT-600' },
    { slug: 'marine-ply-18', sku: null },
  ],
};

describe('the guest board’s cookie', () => {
  it('round-trips, stays small, and reads anything else as no board', () => {
    const value = encodeGuestBoard(board);
    expect(decodeGuestBoard(value)).toEqual(board);
    const full: GuestBoard = {
      ref: REF,
      items: Array.from({ length: MAX_GUEST_ITEMS }, (_, n) => ({
        slug: `a-rather-long-product-slug-for-a-tile-${n}`,
        sku: `SKU-${String(n).padStart(30, '0')}`,
      })),
    };
    // A cookie holds 4 KB; 24 long slugs and SKUs stay under it.
    expect(encodeGuestBoard(full).length).toBeLessThan(4000);
    const forged = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url');
    for (const bad of [
      undefined,
      '',
      'not base64 at all!',
      forged({ v: 2, r: REF, i: [] }),
      forged({ v: 1, r: 'short', i: [] }),
      forged({ v: 1, r: REF, i: [['../etc', null]] }),
      forged({ v: 1, r: REF, i: [['ok', 'lower-case']] }),
      forged({ v: 1, r: REF, i: Array.from({ length: 25 }, () => ['a', null]) }),
      'x'.repeat(5000),
    ]) {
      expect(decodeGuestBoard(bad)).toBeNull();
    }
  });

  it('saves newest first, once each, up to its limit', () => {
    const added = addGuestItem(board, { slug: 'oak-veneer', sku: null });
    expect(added).toEqual({
      ok: true,
      added: true,
      board: { ref: REF, items: [{ slug: 'oak-veneer', sku: null }, ...board.items] },
    });
    expect(addGuestItem(board, { slug: 'statuario-600', sku: 'KAJ-STAT-600' })).toEqual({
      ok: true,
      added: false,
      board,
    });
    // The same product as a whole and as a variant are two things.
    expect(addGuestItem(board, { slug: 'statuario-600', sku: null }).ok).toBe(true);
    const full: GuestBoard = {
      ref: REF,
      items: Array.from({ length: MAX_GUEST_ITEMS }, (_, n) => ({ slug: `p-${n}`, sku: null })),
    };
    expect(addGuestItem(full, { slug: 'one-more', sku: null })).toEqual({
      ok: false,
      reason: 'full',
    });
    expect(removeGuestItem(board, board.items[0]!)).toEqual({ ref: REF, items: [board.items[1]] });
  });
});

describe('the move at sign-in (SF7)', () => {
  it('sends the board with its reference, and the cookie may go once core-api has it', async () => {
    expect(guestImport(board, 'en')).toEqual({
      name: 'Saved before you signed in',
      clientRef: REF,
      items: [
        { productSlug: 'statuario-600', sku: 'KAJ-STAT-600' },
        { productSlug: 'marine-ply-18' },
      ],
    });
    const created = vi.fn(async () => ({ status: 201 }));
    expect(await moveGuest(board, created, 'en')).toBe('moved');
    expect(created).toHaveBeenCalledWith(guestImport(board, 'en'));
    // A replay (a second tab, a lost answer) is the same board: still moved.
    expect(await moveGuest(board, async () => ({ status: 200 }), 'en')).toBe('moved');
  });

  it('keeps the board for another try when core-api cannot take it, and moves nothing empty', async () => {
    expect(await moveGuest(board, async () => ({ status: 503 }), 'en')).toBe('kept');
    expect(await moveGuest(board, async () => ({ status: 401 }), 'en')).toBe('kept');
    expect(await moveGuest(board, async () => Promise.reject(new Error('down')), 'en')).toBe(
      'kept',
    );
    const never = vi.fn(async () => ({ status: 201 }));
    expect(await moveGuest(null, never, 'en')).toBe('none');
    expect(await moveGuest({ ref: REF, items: [] }, never, 'en')).toBe('none');
    expect(never).not.toHaveBeenCalled();
  });
});

describe('board words', () => {
  it('takes a name of 1 to 60 characters and says only what we wrote (W5)', () => {
    expect(boardName('  Kitchen  ')).toBe('Kitchen');
    expect(boardName('')).toBeNull();
    expect(boardName('x'.repeat(61))).toBeNull();
    expect(boardName(null)).toBeNull();
    expect(boardNotice('saved', 'en')).toBe('Saved to your board.');
    expect(boardNotice('BOARD_FULL', 'en')).toContain('60 things');
    expect(boardNotice('<script>', 'en')).toBeNull();
    expect(boardNotice('toString', 'en')).toBeNull();
    expect(boardNotice(undefined, 'en')).toBeNull();
  });
});
