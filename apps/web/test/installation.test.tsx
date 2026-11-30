// The installation add-on on the storefront (docs/design/installation.md §4): a cart line's
// installation in words with its tick, why a ticked one cannot be had, the checkout it blocks and
// the order's installations with their next step. The installation's job page is in
// installation-job.test.tsx.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shopOrder } from './shop-fixtures';

vi.mock('../src/app/actions/cart', () => {
  const action = async () => undefined;
  return {
    addToCart: action,
    addCartSample: action,
    addCartInstallation: action,
    setCartLine: action,
    removeCartLine: action,
    removeCartSample: action,
    removeCartInstallation: action,
    swapCartLine: action,
    moveGuestCart: action,
  };
});
vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return {
    payCheckout: action,
    mockLenderPaysCheckout: action,
    cancelSellerOrder: action,
    confirmShopReceived: action,
    claimShopOrder: action,
    returnShopOrder: action,
    withdrawShopReturn: action,
    setCheckoutLabels: action,
    askPickupCode: action,
    reorder: action,
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const {
  installationBlocks,
  installationNotice,
  installationStatusText,
  installationText,
  installedText,
} = await import('../src/lib/storefront/installation');
const { canCheckOut } = await import('../src/lib/storefront/cart-view');
const { CartGroups } = await import('../src/components/storefront/cart-groups');
const { OrderInstallations } = await import('../src/components/account/shop-order-view');

type Checkout = import('../src/lib/account/orders').Checkout;

const ULID = (c: string) => c.repeat(26);
const offered = {
  selected: false,
  packageName: 'Floor tiling, per sq ft',
  quantity: '186.01',
  unit: 'sqft',
  amountPaise: '987713',
  unavailable: null,
};

describe('a cart line’s installation', () => {
  it('says what is installed, by whom and for how much', () => {
    expect(installationText(offered, 'en')).toBe(
      'Installation of 186.01 sq ft by a verified professional after delivery, ₹9,877.13 with GST',
    );
    // CP7: the work and the platform fee as Commerce splits them, never one figure.
    expect(
      installationText({ ...offered, workPaise: '981813', feePaise: '5900' }, 'en', 'Acme Build'),
    ).toBe(
      'Installation of 186.01 sq ft by a verified professional after delivery, ₹9,818.13 with GST, and Acme Build’s platform fee ₹59 with GST',
    );
    expect(installationText({ ...offered, workPaise: '987713', feePaise: '0' }, 'en')).toBe(
      'Installation of 186.01 sq ft by a verified professional after delivery, ₹9,877.13 with GST',
    );
    expect(
      installationText({ ...offered, unavailable: 'too_large', amountPaise: null }, 'en'),
    ).toContain('more than one installation visit');
    expect(installationText({ ...offered, unavailable: 'trade_buyer' }, 'en')).toContain(
      'business order',
    );
    expect(installationNotice('installation_added', 'en')).toContain(
      'once your goods are delivered',
    );
    expect(installationNotice('INSTALLATION_LIMIT', 'en')).toContain('at most 5');
    expect(installationNotice('nope', 'en')).toBeNull();
  });

  it('blocks the checkout only while a ticked one cannot be had', () => {
    const line = (installation: typeof offered | null) =>
      ({ problems: [], installation }) as unknown as Parameters<
        typeof canCheckOut
      >[0]['lines'][number];
    expect(installationBlocks(line({ ...offered, selected: true }))).toBe(false);
    expect(installationBlocks(line({ ...offered, unavailable: 'not_offered' } as never))).toBe(
      false,
    );
    const blocked = line({ ...offered, selected: true, unavailable: 'not_offered' } as never);
    expect(installationBlocks(blocked)).toBe(true);
    expect(canCheckOut({ lines: [blocked] })).toBe(false);
    expect(canCheckOut({ lines: [line(null)] })).toBe(true);
  });

  it('renders an add or a remove on the line', () => {
    const group = (installation: typeof offered) => [
      {
        key: 'g',
        sellerName: 'Kaveri Tiles',
        seller: null,
        lines: [
          {
            variantId: `var_${ULID('1')}`,
            slug: 'grey-floor-tile',
            sku: 'TILE-600',
            offerId: null,
            title: 'Grey floor tile',
            detail: null,
            image: null,
            unit: 'BOX',
            quantity: 12,
            unitText: null,
            totalPaise: 1416000n,
            problems: [],
            installation,
          },
        ],
      },
    ];
    const add = renderToStaticMarkup(<CartGroups brand={shippedBrand} groups={group(offered)} />);
    expect(add).toContain('Add installation');
    expect(add).toContain('186.01 sq ft');
    const chosen = renderToStaticMarkup(
      <CartGroups brand={shippedBrand} groups={group({ ...offered, selected: true })} />,
    );
    expect(chosen).toContain('Remove installation');
    expect(chosen).toContain('data-selected');
  });
});

describe('an order’s installations', () => {
  const checkout = (status: string, delivered: boolean) =>
    ({
      orders: [{ ...shopOrder(), deliveredAt: delivered ? '2026-10-16T10:30:00.000Z' : null }],
      installations: [
        {
          jobId: `qjb_${ULID('2')}`,
          orderId: shopOrder().id,
          variantId: `var_${ULID('1')}`,
          packageName: 'Floor tiling, per sq ft',
          quantity: '186.01',
          unit: 'sqft',
          amountPaise: '987713',
          status,
          startsAt: null,
        },
      ],
    }) as unknown as Checkout;

  it('asks for a time once the goods are delivered, and says when they are not', () => {
    const due = renderToStaticMarkup(
      <OrderInstallations checkout={checkout('unscheduled', true)} />,
    );
    expect(due).toContain('Choose a time');
    expect(due).toContain(`/account/jobs/qjb_${ULID('2')}`);
    const waiting = renderToStaticMarkup(
      <OrderInstallations checkout={checkout('unscheduled', false)} />,
    );
    expect(waiting).toContain('once your goods are delivered');
    expect(
      renderToStaticMarkup(
        <OrderInstallations checkout={{ ...checkout('paid', true), installations: [] }} />,
      ),
    ).toBe('');
  });

  it('tells each state in words', () => {
    const when = (at: string) => `at ${at}`;
    expect(installationStatusText({ status: 'paid', startsAt: 'T' }, true, when, 'en')).toContain(
      'Booked for at T',
    );
    expect(
      installationStatusText({ status: 'accepted', startsAt: 'T' }, true, when, 'en'),
    ).toContain('coming on at T');
    expect(
      installationStatusText({ status: 'refunding', startsAt: null }, true, when, 'en'),
    ).toContain('on its way back');
    expect(installationStatusText({ status: 'released', startsAt: 'T' }, true, when, 'en')).toBe(
      'Done and paid.',
    );
    expect(installedText({ quantity: '3', unit: 'nos' }, 'en')).toBe('3 pieces');
  });
});
