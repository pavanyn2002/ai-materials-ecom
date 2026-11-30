// Shared carts (docs/design/shared-carts.md): the note's limit; each shared line priced now at the
// visitor's place or said why not (H2); the total of what can be bought; the take's way to the cart
// naming what was skipped; the sharer's rows (H4: opened and bought, never who); the return paths
// that bring a recipient back; and the pieces as they render, working without scripts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/shared-carts', () => ({
  shareCart: async () => ({ status: 'idle' }),
  takeSharedCart: async () => undefined,
}));

const shared = await import('../src/lib/storefront/shared-carts');
const { ShareCart } = await import('../src/components/storefront/share-cart');
const { SharedLines, SharedSummaryBox, SkippedFromShare } =
  await import('../src/components/storefront/shared-cart');
const { day } = await import('../src/lib/account/format');
const { safeNext, signInPath } = await import('../src/lib/account/paths');
const { shopReturnPath } = await import('../src/lib/storefront/paths');
const { cartNotice } = await import('../src/lib/storefront/cart');

const VAR = (n: number) => `var_01M4T00000000000000000VAR${n}`;
// A link token's shape: 43 base64url characters.
const TOKEN = 'T'.repeat(43);
const PLACE = { city: 'Bengaluru', pincode: '560038' };

const offer = (over: Record<string, unknown> = {}) => ({
  offerId: 'cpi_01M4T00000000000000000FFR1',
  sellerOrgId: 'org_01M4T00000000000000000SELL',
  pricePaise: '100000',
  mrpPaise: null,
  unit: 'BOX' as const,
  gstRateBps: 1800,
  minQuantity: 1,
  maxQuantity: null,
  deliveryDays: 3,
  freightPaise: '20000',
  landedPricePaise: '105000',
  // Commerce's figures with GST for the line's four boxes (shared-carts' route asks per line).
  unitWithGstPaise: '118000',
  lineGstPaise: '72000',
  lineTotalPaise: '472000',
  ...over,
});

const line = (n: number, over: Record<string, unknown> = {}) =>
  ({
    variantId: VAR(n),
    quantity: 4,
    productSlug: `matt-tile-${n}`,
    title: `Matt tile ${n}`,
    attributes: null,
    offer: offer(),
    ...over,
  }) as Parameters<typeof shared.sharedLineView>[0];

const share = (over: Record<string, unknown> = {}) =>
  ({
    id: 'shc_01M4T00000000000000000SHR1',
    lines: [
      { variantId: VAR(1), quantity: 4 },
      { variantId: VAR(2), quantity: 1 },
    ],
    note: null,
    expiresAt: '2026-11-02T10:00:00.000Z',
    revokedAt: null,
    firstOpenedAt: null,
    lastOpenedAt: null,
    openedCount: 0,
    takenCount: 0,
    boughtAt: null,
    createdAt: '2026-10-19T10:00:00.000Z',
    ...over,
  }) as Parameters<typeof shared.shareRow>[0];

const NOW = new Date('2026-10-20T10:00:00.000Z');

describe('the share note', () => {
  it('is trimmed, empty as none, and refused over 300 characters', () => {
    expect(shared.shareNote('  For the kitchen  ')).toEqual({ ok: true, note: 'For the kitchen' });
    expect(shared.shareNote('   ')).toEqual({ ok: true, note: null });
    expect(shared.shareNote(null)).toEqual({ ok: true, note: null });
    expect(shared.shareNote('x'.repeat(300))).toEqual({ ok: true, note: 'x'.repeat(300) });
    expect(shared.shareNote('x'.repeat(301))).toEqual({ ok: false });
  });

  it('says each refusal in our words, and an unknown one generically', () => {
    expect(shared.shareErrorText('CART_EMPTY', 'en')).toMatch(/cart is empty/);
    expect(shared.shareErrorText('TOO_MANY_SHARES', 'en')).toMatch(/Revoke one/);
    expect(shared.shareErrorText('WHATEVER', 'en')).toBe('We could not make the link; try again.');
  });
});

describe('a shared line priced at the visitor’s place (H2)', () => {
  it('prices a line sold here with GST, per unit, delivered and when it arrives', () => {
    const view = shared.sharedLineView(line(1), PLACE, 'en');
    expect(view).toMatchObject({
      status: 'buyable',
      problem: null,
      title: 'Matt tile 1',
      quantity: '4 boxes',
      href: `/products/matt-tile-1?variant=${VAR(1)}&quantity=4`,
      unitText: '₹1,180 a box',
      totalPaise: 472000n,
      delivered: '₹1,230 per box delivered to 560038',
      delivery: 'Delivered in about 3 days',
    });
  });

  it('says a line with no winner here, or one without a GST rate, is not sold here now', () => {
    const none = shared.sharedLineView(line(2, { offer: null }), PLACE, 'en');
    expect(none).toMatchObject({
      status: 'not_here',
      problem: 'Not sold for delivery to 560038, Bengaluru now',
      quantity: '4',
      totalPaise: null,
      href: `/products/matt-tile-2?variant=${VAR(2)}&quantity=4`,
    });
    const untaxed = shared.sharedLineView(
      line(3, {
        offer: offer({
          gstRateBps: null,
          unitWithGstPaise: null,
          lineGstPaise: null,
          lineTotalPaise: null,
        }),
      }),
      {
        city: 'Bengaluru',
        pincode: null,
      },
      'en',
    );
    expect(untaxed).toMatchObject({
      status: 'not_here',
      problem: 'Not sold for delivery to Bengaluru now',
      quantity: '4 boxes',
      unitText: null,
    });
  });

  it('says a product no longer on sale anywhere is no longer sold, without a link', () => {
    const gone = shared.sharedLineView(
      line(4, { productSlug: null, title: null, offer: null }),
      PLACE,
      'en',
    );
    expect(gone).toMatchObject({
      status: 'gone',
      problem: 'No longer sold',
      href: null,
      title: 'A product no longer on sale',
    });
  });

  it('totals only what can be bought, and counts the rest', () => {
    const views = [
      shared.sharedLineView(line(1), PLACE, 'en'),
      shared.sharedLineView(
        line(2, { quantity: 1, offer: offer({ lineGstPaise: '18000', lineTotalPaise: '118000' }) }),
        PLACE,
        'en',
      ),
      shared.sharedLineView(line(3, { offer: null }), PLACE, 'en'),
    ];
    expect(shared.sharedCartSummary(views)).toEqual({
      totalPaise: 472000n + 118000n,
      buyable: 2,
      unavailable: 1,
    });
    expect(shared.sharedCartSummary([])).toEqual({ totalPaise: 0n, buyable: 0, unavailable: 0 });
    expect(shared.thingsText(1, 'en')).toBe('1 thing');
    expect(shared.thingsText(3, 'en')).toBe('3 things');
  });
});

describe('taking a shared cart (H3)', () => {
  it('carries each line’s product so the cart can name what was skipped', () => {
    const views = [line(1), line(2, { productSlug: null })].map((l) =>
      shared.sharedLineView(l, PLACE, 'en'),
    );
    const fields = views.map(shared.lineField);
    expect(fields).toEqual([`${VAR(1)} matt-tile-1`, VAR(2)]);
    expect(shared.lineSlugs([...fields, 'var_bad x', `${VAR(5)} Not A Slug`, 7])).toEqual(
      new Map([[VAR(1), 'matt-tile-1']]),
    );
  });

  it('goes to the cart, naming the skipped products by slug once each', () => {
    const slugs = new Map([
      [VAR(1), 'matt-tile-1'],
      [VAR(2), 'grout'],
    ]);
    expect(shared.takenCartPath([], slugs)).toBe('/cart?cart=shared_taken');
    expect(
      shared.takenCartPath(
        [{ variantId: VAR(1) }, { variantId: VAR(2) }, { variantId: VAR(9) }],
        slugs,
      ),
    ).toBe('/cart?cart=shared_taken_some&skipped=matt-tile-1%2Cgrout');
    expect(shared.takenCartPath([{ variantId: VAR(9) }], slugs)).toBe(
      '/cart?cart=shared_taken_some',
    );
    expect(cartNotice('shared_taken', 'en')).toMatch(/in your cart/);
    expect(cartNotice('shared_taken_some', 'en')).toMatch(/except/);
  });

  it('reads the skipped slugs from the cart’s URL: well-formed, once each, at most 20', () => {
    expect(shared.skippedSlugs(undefined)).toEqual([]);
    expect(shared.skippedSlugs('grout,grout,<b>,Matt,matt-tile-1')).toEqual([
      'grout',
      'matt-tile-1',
    ]);
    const many = Array.from({ length: 25 }, (_, i) => `tile-${i}`).join(',');
    expect(shared.skippedSlugs(many)).toHaveLength(20);
  });

  it('says only the notices it wrote', () => {
    expect(shared.takeNotice('failed', 'en')).toMatch(/try again/);
    expect(shared.takeNotice('<b>', 'en')).toBeNull();
    expect(shared.takeNotice(undefined, 'en')).toBeNull();
    expect(shared.shareListNotice('revoked', 'en')).toMatch(/revoked/);
    expect(shared.shareListNotice('nope', 'en')).toBeNull();
  });

  it('brings a recipient back to the shared page after signing in, and to it from the place form', () => {
    const path = shared.sharedCartPath(TOKEN);
    expect(path).toBe(`/c/${TOKEN}`);
    expect(safeNext(path)).toBe(path);
    expect(signInPath(path)).toBe(`/account/sign-in?next=${encodeURIComponent(path)}`);
    expect(shopReturnPath(path)).toBe(path);
    for (const bad of [`/c/${TOKEN}x`, '/c/short', `/c/${TOKEN}?next=//evil`, `//c/${TOKEN}`]) {
      expect(safeNext(bad)).toBe('/account/projects');
      expect(shopReturnPath(bad)).toBe('/products');
    }
    expect(shared.SHARE_TOKEN.test(TOKEN)).toBe(true);
  });
});

describe('the sharer’s rows (H4)', () => {
  it('shows a working link not yet opened, taken or bought, that can be revoked', () => {
    const row = shared.shareRow(share({ note: 'Kitchen, phase 1' }), NOW, 'en');
    expect(row).toMatchObject({
      status: { label: 'Working', tone: 'safe' },
      note: 'Kitchen, phase 1',
      things: '2 things',
      expiry: `Works until ${day('2026-11-02T10:00:00.000Z')}`,
      opened: 'Not opened yet',
      taken: 'Not taken into a cart yet',
      bought: 'Not bought yet',
      canRevoke: true,
    });
    expect(row.created).toMatch(/^Shared 19 Oct/);
  });

  it('counts the openings with the first and last time, and the takes', () => {
    const once = shared.shareRow(
      share({
        openedCount: 1,
        firstOpenedAt: '2026-10-19T11:00:00.000Z',
        lastOpenedAt: '2026-10-19T11:00:00.000Z',
        takenCount: 1,
      }),
      NOW,
      'en',
    );
    expect(once.opened).toMatch(/^Opened once, 19 Oct/);
    expect(once.taken).toBe('Taken into a cart');
    const twice = shared.shareRow(
      share({
        openedCount: 2,
        firstOpenedAt: '2026-10-19T11:00:00.000Z',
        lastOpenedAt: '2026-10-20T09:00:00.000Z',
      }),
      NOW,
      'en',
    );
    expect(twice.opened).toMatch(/^Opened twice: first 19 Oct.*, last 20 Oct/);
    const many = shared.shareRow(
      share({
        openedCount: 5,
        firstOpenedAt: '2026-10-19T11:00:00.000Z',
        lastOpenedAt: '2026-10-20T09:00:00.000Z',
        takenCount: 3,
      }),
      NOW,
      'en',
    );
    expect(many.opened).toMatch(/^Opened 5 times/);
    expect(many.taken).toBe('Taken into 3 carts');
  });

  it('says a bought, revoked or expired link, and offers no revoke once it has stopped', () => {
    const bought = shared.shareRow(share({ boughtAt: '2026-10-20T08:00:00.000Z' }), NOW, 'en');
    expect(bought.status).toEqual({ label: 'Bought', tone: 'done' });
    expect(bought.bought).toBe(`Bought ${day('2026-10-20T08:00:00.000Z')}`);
    expect(bought.canRevoke).toBe(true);
    const revoked = shared.shareRow(share({ revokedAt: '2026-10-20T08:00:00.000Z' }), NOW, 'en');
    expect(revoked.status.label).toBe('Revoked');
    expect(revoked.expiry).toMatch(/^Revoked 20 Oct/);
    expect(revoked.canRevoke).toBe(false);
    const expired = shared.shareRow(share(), new Date('2026-11-03T00:00:00.000Z'), 'en');
    expect(expired.status).toEqual({ label: 'Expired', tone: 'neutral' });
    expect(expired.expiry).toBe(`Expired ${day('2026-11-02T10:00:00.000Z')}`);
    expect(expired.canRevoke).toBe(false);
  });
});

describe('the shared cart as it renders', () => {
  const views = [
    shared.sharedLineView(line(1), PLACE, 'en'),
    shared.sharedLineView(line(2, { offer: null }), PLACE, 'en'),
    shared.sharedLineView(line(3, { productSlug: null, offer: null }), PLACE, 'en'),
  ];
  const summary = shared.sharedCartSummary(views);
  const box = (signedIn: boolean, s = summary) =>
    renderToStaticMarkup(
      <SharedSummaryBox
        token={TOKEN}
        lines={views}
        summary={s}
        expiresAt="2026-11-02T10:00:00.000Z"
        where="560038, Bengaluru"
        signedIn={signedIn}
      />,
    );

  it('lists each line with its price and delivery, or why it cannot be bought here', () => {
    const html = renderToStaticMarkup(<SharedLines lines={views} />);
    expect(html).toContain(`href="/products/matt-tile-1?variant=${VAR(1)}&amp;quantity=4"`);
    expect(html).toContain('Quantity: 4 boxes');
    expect(html).toContain('₹4,720');
    expect(html).toContain('Delivered in about 3 days');
    expect(html).toContain('Not sold for delivery to 560038, Bengaluru now');
    expect(html).toContain('No longer sold');
    expect(html).toContain('data-status="gone"');
  });

  it('signed in, takes the lines with a form that names each line’s product', () => {
    const html = box(true);
    expect(html).toContain('Goods with GST');
    expect(html).toContain('₹4,720');
    expect(html).toContain(`name="token" value="${TOKEN}"`);
    expect(html).toContain(`name="line" value="${VAR(1)} matt-tile-1"`);
    expect(html).toContain('Approve and pay');
    expect(html).toContain('Adds the 1 thing sold here');
    expect(html).toContain(`This link works until ${day('2026-11-02T10:00:00.000Z')}`);
    expect(html).toMatch(/not\s+paid or charged/);
  });

  it('signed out, sends them to sign in and back here', () => {
    const html = box(false);
    expect(html).toContain(`href="/account/sign-in?next=%2Fc%2F${TOKEN}"`);
    expect(html).not.toContain('name="token"');
  });

  it('offers no approval when nothing can be delivered here', () => {
    const html = box(true, { totalPaise: 0n, buyable: 0, unavailable: 3 });
    expect(html).toContain('Nothing here can be delivered to 560038, Bengaluru now');
    expect(html).not.toContain('Approve and pay');
  });

  it('names what a take skipped, and nothing when it skipped nothing', () => {
    const html = renderToStaticMarkup(
      <SkippedFromShare
        products={[{ slug: 'grout', title: 'Epoxy grout', href: '/products/grout' }]}
        where="Bengaluru"
      />,
    );
    expect(html).toContain('Not added to your cart');
    expect(html).toContain('<a href="/products/grout">Epoxy grout</a>');
    expect(renderToStaticMarkup(<SkippedFromShare products={[]} where="Bengaluru" />)).toBe('');
  });
});

describe('the cart’s share control', () => {
  it('starts folded, with the note limited to 300 characters', () => {
    const html = renderToStaticMarkup(<ShareCart days={14} />);
    expect(html).toContain('Share this cart');
    expect(html).toContain('maxLength="300"');
    expect(html).toContain('works for 14 days');
    expect(html).toContain('Make the link');
  });

  it('shows the link once with a copy button, its expiry and that the recipient pays', () => {
    const html = renderToStaticMarkup(
      <ShareCart
        days={14}
        initial={{
          status: 'shared',
          link: `https://example.test/c/${TOKEN}`,
          expiresAt: '2026-11-02T10:00:00.000Z',
        }}
      />,
    );
    expect(html).toContain(`value="https://example.test/c/${TOKEN}"`);
    expect(html).toContain('Copy the link');
    expect(html).toContain(`It works until ${day('2026-11-02T10:00:00.000Z')}`);
    expect(html).toContain('pays for them');
    expect(html).toContain('href="/account/shared-carts"');
  });

  it('says why a share was refused', () => {
    const html = renderToStaticMarkup(
      <ShareCart
        days={14}
        initial={{ status: 'error', message: shared.shareErrorText('CART_EMPTY', 'en') }}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Your cart is empty');
  });
});
