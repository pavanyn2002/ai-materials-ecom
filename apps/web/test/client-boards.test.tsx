// Client boards (docs/design/client-boards.md): the margin, quantity and words the forms take; the
// price each mode lets the client see (C2), never the trade price in `client` mode and nothing in
// `none`; the client's answer forms only when verified (C4); the designer's prices, answers, link
// and convert button; the link shown once; and the cart's way back naming what was skipped (C5).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ClientItem, Decision, DesignerBoard } from '../src/lib/storefront/client-boards';

vi.mock('../src/app/actions/client-boards', () => ({
  shareBoard: async () => ({ status: 'idle' }),
  decideClientBoard: async () => undefined,
}));
vi.mock('../src/app/account/(signed-in)/boards/actions', () => ({
  convertBoard: async () => undefined,
  priceBoard: async () => undefined,
  revokeBoardLink: async () => undefined,
}));

const boards = await import('../src/lib/storefront/client-boards');
const { ClientBoardItems } = await import('../src/components/storefront/client-board');
const { ClientBoardPanel } = await import('../src/components/account/client-board-panel');
const { ShareBoard } = await import('../src/components/account/share-board');
const { SkippedFromShare } = await import('../src/components/storefront/shared-cart');
const { safeNext, signInPath } = await import('../src/lib/account/paths');
const { cartNotice } = await import('../src/lib/storefront/cart');
const { day } = await import('../src/lib/account/format');

const TOKEN = 'B'.repeat(43);
const ITEM = (n: number) => `bdi_01M4T00000000000000000ITM${n}`;
const BOARD = 'brd_01M4T00000000000000000BRD1';

type Mode = 'none' | 'client' | 'trade';

/** A client's item as core-api answers it in each mode: ₹900 at trade, ₹1,080 with 20%. */
const clientItem = (n: number, mode: Mode, over: Record<string, unknown> = {}) =>
  ({
    id: ITEM(n),
    productSlug: `matt-tile-${n}`,
    sku: `MATT-${n}`,
    title: `Matt tile ${n}`,
    brand: 'Kajaria',
    categoryName: 'Floor tiles',
    imageUrl: null,
    quantity: 4,
    spec: 'Matt, 600 x 600, the living room',
    unitPricePaise: mode === 'none' ? null : mode === 'client' ? '108000' : '90000',
    priceKind: mode === 'none' ? null : mode,
    ...over,
  }) as ClientItem;

const render = (mode: Mode, canDecide = false, decisions: Decision[] = []) =>
  renderToStaticMarkup(
    <ClientBoardItems
      token={TOKEN}
      name="Living room"
      items={[clientItem(1, mode), clientItem(2, mode)]}
      decisions={decisions}
      canDecide={canDecide}
    />,
  );

describe('the forms’ values', () => {
  it('takes a margin of 0–100% with up to two decimals as basis points', () => {
    expect(boards.marginBpsOf('20')).toBe(2000);
    expect(boards.marginBpsOf(' 12.5 % ')).toBe(1250);
    expect(boards.marginBpsOf('12.55')).toBe(1255);
    expect(boards.marginBpsOf('100')).toBe(10_000);
    expect(boards.marginBpsOf('')).toBe(0);
    for (const bad of ['100.01', '-1', '1.234', 'abc', '1e2', null]) {
      expect(boards.marginBpsOf(bad)).toBeNull();
    }
    expect(boards.marginPercent(1250)).toBe('12.5');
    expect(boards.marginPercent(0)).toBe('0');
  });

  it('takes a whole quantity 1–1,00,000, empty as none', () => {
    expect(boards.boardQuantityOf('12')).toEqual({ ok: true, value: 12 });
    expect(boards.boardQuantityOf(' ')).toEqual({ ok: true, value: null });
    expect(boards.boardQuantityOf('100000')).toEqual({ ok: true, value: 100_000 });
    for (const bad of ['0', '100001', '1.5', 'two', '-3']) {
      expect(boards.boardQuantityOf(bad)).toEqual({ ok: false });
    }
  });

  it('takes words up to their limit, empty as none', () => {
    expect(boards.wordsOf('  Matt  ', boards.MAX_SPEC)).toEqual({ ok: true, value: 'Matt' });
    expect(boards.wordsOf('', boards.MAX_SPEC)).toEqual({ ok: true, value: null });
    expect(boards.wordsOf('x'.repeat(301), boards.MAX_SPEC)).toEqual({ ok: false });
    expect(boards.wordsOf('x'.repeat(500), boards.MAX_COMMENT)).toMatchObject({ ok: true });
    expect(boards.showPricesOf('client')).toBe('client');
    expect(boards.showPricesOf('toString')).toBeNull();
  });
});

describe('the words', () => {
  it('has words for each code, and none for one it did not write', () => {
    expect(boards.clientBoardNotice('NO_LIVE_LINK', 'en')).toMatch(/Share the board again/);
    expect(boards.clientBoardNotice('created_some', 'en')).toMatch(/no longer on sale/);
    expect(boards.clientBoardNotice('<b>', 'en')).toBeNull();
    expect(boards.shareBoardError('CONTACT_INVALID', 'en')).toMatch(/mobile number or email/);
    expect(boards.shareBoardError('SOMETHING_NEW', 'en')).toBe(
      'We could not make the link; try again.',
    );
    for (const code of ['OWN_BOARD', 'NOT_VERIFIED', 'IDENTITY_UNAVAILABLE', 'ITEM_NOT_ON_BOARD']) {
      expect(boards.decidedNotice(code, 'en')).toBeTruthy();
    }
    expect(boards.decidedNotice('constructor', 'en')).toBeNull();
    expect(cartNotice('board_converted', 'en')).toMatch(/approved things are in your cart/);
  });

  it('says a price as its kind, before GST, and nothing when the mode hides it', () => {
    expect(boards.clientPriceText({ unitPricePaise: '108000', priceKind: 'client' }, 'en')).toBe(
      'Your price: ₹1,080 each, before GST',
    );
    expect(boards.clientPriceText({ unitPricePaise: '90000', priceKind: 'trade' }, 'en')).toBe(
      'Trade price: ₹900 each, before GST',
    );
    expect(boards.clientPriceText({ unitPricePaise: null, priceKind: null }, 'en')).toBeNull();
    expect(boards.seenPriceText({ unitPricePaise: '108000', priceKind: 'client' }, 'en')).toBe(
      '₹1,080, your client price',
    );
    expect(boards.seenPriceText({ unitPricePaise: null, priceKind: null }, 'en')).toBeNull();
  });

  it('says a link’s state by its hint, never more', () => {
    expect(boards.linkStateText({ state: 'live', contactHint: 'a…@example.com' }, 'en')).toBe(
      'Shared with a…@example.com',
    );
    expect(boards.linkStateText({ state: 'revoked', contactHint: '••••6789' }, 'en')).toMatch(
      /stopped/,
    );
    expect(boards.linkStateText({ state: 'expired', contactHint: '••••6789' }, 'en')).toMatch(
      /expired/,
    );
  });
});

describe('the client’s way in', () => {
  it('brings the client back to the board after signing in', () => {
    const path = boards.clientBoardPath(TOKEN);
    expect(path).toBe(`/b/${TOKEN}`);
    expect(safeNext(path)).toBe(path);
    expect(signInPath(path)).toBe(`/account/sign-in?next=${encodeURIComponent(path)}`);
    for (const bad of [`/b/${TOKEN}x`, '/b/short', `/b/${TOKEN}?x=1`, `//b/${TOKEN}`]) {
      expect(safeNext(bad)).toBe('/account/projects');
    }
    expect(boards.CLIENT_BOARD_TOKEN.test(TOKEN)).toBe(true);
  });
});

describe('the client’s page per mode (C2)', () => {
  it('shows the client price and never the trade price in `client` mode', () => {
    const html = render('client');
    expect(html).toContain('Your price: ₹1,080 each, before GST');
    expect(html).not.toContain('Trade price');
    expect(html).not.toContain('₹900');
    expect(html).toContain('Matt, 600 x 600, the living room');
    expect(html).toContain('Quantity: 4');
  });

  it('shows the trade price as such in `trade` mode', () => {
    const html = render('trade');
    expect(html).toContain('Trade price: ₹900 each, before GST');
    expect(html).not.toContain('Your price');
  });

  it('shows no price at all in `none` mode', () => {
    const html = render('none');
    expect(html).not.toContain('₹');
    expect(html).not.toContain('No price yet');
    expect(html).toContain('Matt tile 1');
  });

  it('says a thing has no price yet when the board shows prices', () => {
    const html = renderToStaticMarkup(
      <ClientBoardItems
        token={TOKEN}
        name="Living room"
        items={[
          clientItem(1, 'client'),
          clientItem(2, 'client', { unitPricePaise: null, priceKind: null }),
        ]}
        decisions={[]}
        canDecide={false}
      />,
    );
    expect(html).toContain('No price yet');
  });

  it('offers answers only to the verified client, keeping the last one and its comment', () => {
    expect(render('client')).not.toContain('<form');
    const html = render('client', true, [
      {
        itemId: ITEM(1),
        decision: 'rejected',
        comment: 'Too dark for us',
        unitPricePaise: '108000',
        priceKind: 'client',
        decidedAt: '2026-10-21T10:00:00.000Z',
      },
    ]);
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).toContain(`name="token" value="${TOKEN}"`);
    expect(html).toContain(`name="itemId" value="${ITEM(1)}"`);
    expect(html).toContain('value="approved"');
    expect(html).toContain('value="rejected"');
    expect(html).toContain('You rejected this');
    expect(html).toContain('Too dark for us');
    expect(html).toContain('maxLength="500"');
    // Two sizes of one product read apart, and each control is named for its variant.
    expect(html).toContain('Kajaria · Floor tiles · MATT-1');
    expect(html).toContain('Approve<span class="sr-only"> Matt tile 1 (MATT-1)</span>');
    expect(html).toContain(' on Matt tile 2 (MATT-2)</span>');
    expect(boards.itemLabel({ title: 'Matt tile', sku: null })).toBe('Matt tile');
  });
});

describe('the designer’s panel', () => {
  const designer = (over: Partial<DesignerBoard> = {}): DesignerBoard => ({
    board: { id: BOARD, name: 'Living room', marginBps: 2000, showPrices: 'client' },
    buyerOrgId: 'org_01M4T00000000000000000FIRM',
    items: [1, 2].map((n) => ({
      id: ITEM(n),
      productId: `prd_01M4T00000000000000000PRD${n}`,
      productSlug: `matt-tile-${n}`,
      sku: n === 1 ? 'MATT-1' : null,
      title: `Matt tile ${n}`,
      brand: 'Kajaria',
      categoryName: 'Floor tiles',
      imageUrl: null,
      quantity: n === 1 ? 4 : null,
      spec: null,
      addedAt: '2026-10-20T10:00:00.000Z',
      tradeUnitPaise: n === 1 ? '90000' : null,
      clientUnitPaise: n === 1 ? '108000' : null,
    })),
    link: {
      id: 'bsh_01M4T00000000000000000LNK1',
      contactKind: 'email',
      contactHint: 'a…@example.com',
      city: 'Bengaluru',
      pincode: '560038',
      buyerOrgId: 'org_01M4T00000000000000000FIRM',
      state: 'live',
      expiresAt: '2026-11-20T10:00:00.000Z',
      firstOpenedAt: null,
      convertedAt: null,
      createdAt: '2026-10-21T10:00:00.000Z',
    },
    decisions: [
      {
        itemId: ITEM(1),
        decision: 'approved',
        comment: 'Love it',
        unitPricePaise: '108000',
        priceKind: 'client',
        decidedAt: '2026-10-21T11:00:00.000Z',
      },
    ],
    ...over,
  });

  it('shows each thing’s trade and client price, the answers, the link and the convert button', () => {
    const html = renderToStaticMarkup(
      <ClientBoardPanel client={designer()} where="560038, Bengaluru" />,
    );
    expect(html).toContain('₹900');
    expect(html).toContain('₹1,080');
    expect(html).toContain('No price');
    expect(html).toContain('Approved');
    expect(html).toContain('Love it');
    expect(html).toContain('Saw ₹1,080, your client price');
    expect(html).toContain('Not answered');
    expect(html).toContain('Shared with a…@example.com');
    expect(html).toContain('Not opened yet');
    expect(html).toContain(`Works until ${day('2026-11-20T10:00:00.000Z')}`);
    expect(html).toContain('Stop this link');
    expect(html).toContain('Add approved items to my cart');
    expect(html).toContain('value="20"');
    expect(html).toContain('Sharing again stops the link you sent before.');
    expect(html).toContain('Matt tile 1 (MATT-1)<span');
    expect(html).toContain('Matt tile 2<span');
  });

  it('offers no convert before an approval, and no stop on a link that ended', () => {
    const html = renderToStaticMarkup(
      <ClientBoardPanel
        client={designer({
          decisions: [],
          link: { ...designer().link!, state: 'expired' },
          buyerOrgId: null,
        })}
        where="Bengaluru"
      />,
    );
    expect(html).not.toContain('Add approved items to my cart');
    expect(html).not.toContain('Stop this link');
    expect(html).toContain('has expired');
    expect(html).toContain('at list prices');
  });

  it('shows the link once with a copy button, for whom and until when', () => {
    const html = renderToStaticMarkup(
      <ShareBoard
        boardId={BOARD}
        live={false}
        initial={{
          status: 'shared',
          link: `https://example.test/b/${TOKEN}`,
          expiresAt: '2026-11-20T10:00:00.000Z',
          hint: 'a…@example.com',
        }}
      />,
    );
    expect(html).toContain(`value="https://example.test/b/${TOKEN}"`);
    expect(html).toContain('Copy the link');
    expect(html).toContain('only for whoever signs in with a…@example.com');
    const idle = renderToStaticMarkup(<ShareBoard boardId={BOARD} live={false} />);
    expect(idle).toContain('Your client’s mobile number or email');
    expect(idle).toContain('works for 30 days');
  });
});

describe('converting (C5)', () => {
  const slugs = new Map([
    [ITEM(1), 'matt-tile-1'],
    [ITEM(2), 'matt-tile-2'],
  ]);

  it('goes to the cart, naming what was skipped and why, and the buyer’s notice', () => {
    expect(boards.convertedCartPath({ skipped: [], buyerNotice: null }, slugs)).toBe(
      '/cart?cart=board_converted',
    );
    const path = boards.convertedCartPath(
      {
        skipped: [
          { itemId: ITEM(1), code: 'needs_quantity' },
          { itemId: ITEM(2), code: 'SOMETHING<NEW>' },
          { itemId: ITEM(9), code: 'CART_FULL' },
        ],
        buyerNotice: 'not_verified',
      },
      slugs,
    );
    const query = new URL(path, 'https://example.test').searchParams;
    expect(query.get('cart')).toBe('board_converted_some');
    expect(query.get('buyer')).toBe('not_verified');
    expect(boards.boardSkipped(query.get('skipped') ?? undefined, 'en')).toEqual([
      { slug: 'matt-tile-1', why: boards.skipText('needs_quantity', 'en') },
      { slug: 'matt-tile-2', why: boards.skipText('failed', 'en') },
    ]);
  });

  it('reads only well-formed skipped things and buyer notices from the URL', () => {
    expect(boards.boardSkipped('Bad Slug:CART_FULL,ok-slug:<b>,grout:NOT_OFFERED', 'en')).toEqual([
      { slug: 'grout', why: boards.skipText('NOT_OFFERED', 'en') },
    ]);
    expect(boards.boardSkipped('grout:SOMETHING_ELSE', 'en')).toEqual([
      { slug: 'grout', why: boards.skipText('failed', 'en') },
    ]);
    expect(boards.boardSkipped(undefined, 'en')).toEqual([]);
    expect(boards.boardBuyerNotice('not_a_member')).toBe('not_a_member');
    expect(boards.boardBuyerNotice('<b>')).toBeNull();
    // Nothing went in the cart: the board page says it, pointing to the cart, not "below".
    expect(boards.boardBuyerText('not_a_member', 'en')).toContain('Choose again in your cart');
  });

  it('names the skipped things in the cart with why', () => {
    const html = renderToStaticMarkup(
      <SkippedFromShare
        fromBoard
        products={[
          {
            slug: 'grout',
            title: 'Epoxy grout',
            href: '/products/grout',
            why: 'your cart is full',
          },
        ]}
        where="Bengaluru"
      />,
    );
    expect(html).toContain('approved things from your client’s board');
    expect(html).toContain('<a href="/products/grout">Epoxy grout</a>: your cart is full');
  });
});
