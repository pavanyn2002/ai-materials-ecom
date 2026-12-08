// The shop's cart and order screens as they render (storefront.md slice F; marketplace-orders.md
// §4): lines grouped by seller with their problems, "Add to cart" and its notices, the address
// fields, the payment card, and each seller's part offering only what its state allows.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shopOrder, shopReturn } from './shop-fixtures';

vi.mock('../src/app/actions/cart', () => {
  const action = async () => undefined;
  return {
    addToCart: action,
    setCartLine: action,
    removeCartLine: action,
    swapCartLine: action,
    moveGuestCart: action,
  };
});
vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return {
    payCheckout: action,
    payBalance: action,
    cancelCheckout: action,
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
vi.mock('../src/app/actions/materials-orders', () => {
  const action = async () => undefined;
  return { cancelOrder: action, claimOrder: action, confirmReceived: action, payOrder: action };
});
vi.mock('../src/app/actions/project-materials', () => ({
  placeOrder: async () => undefined,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { CartGroups } = await import('../src/components/storefront/cart-groups');
const { AddToCart } = await import('../src/components/storefront/add-to-cart');
const { AddressFields } = await import('../src/components/account/address-fields');
const { CheckoutPayment, Reorder, SellerOrderSection } =
  await import('../src/components/account/shop-order-view');
const { SellerCard } = await import('../src/components/account/seller-card');
type Checkout = import('../src/lib/account/orders').Checkout;
type SellerFacts = import('../src/components/account/seller-card').SellerFacts;

const NOW = new Date('2026-10-17T06:00:00.000Z');
const ULID = (c: string) => c.repeat(26);
const seller = {
  orgId: `org_${ULID('A')}`,
  legalName: 'Kaveri Building Supplies Private Limited',
  gstin: '29AAECK1234M1Z2',
  address: '14 Old Madras Road, Bengaluru',
  udyamNumber: null,
  carePhone: null,
  careEmail: null,
  rating: { average: null, count: 0 },
};

describe('the cart', () => {
  it('groups lines by seller, with prices, quantities, problems and the forms that change them', () => {
    const html = renderToStaticMarkup(
      <CartGroups
        brand={shippedBrand}
        groups={[
          {
            key: 'a',
            sellerName: 'Kaveri Supplies',
            seller,
            delivery: 'Arrives by 20 Oct 2026. Delivery ₹236 with GST.',
            lines: [
              {
                variantId: `var_${ULID('1')}`,
                slug: 'statuario-tile',
                sku: 'TILE-600',
                offerId: `cpi_${ULID('1')}`,
                title: 'Statuario tile',
                detail: 'SKU TILE-600',
                image: null,
                unit: 'BOX',
                quantity: 4,
                unitText: '₹1,180 a box',
                totalPaise: 472000n,
                problems: [],
              },
              {
                variantId: `var_${ULID('2')}`,
                slug: null,
                sku: null,
                offerId: null,
                title: 'No longer on sale',
                detail: null,
                image: null,
                unit: null,
                quantity: 1,
                unitText: null,
                totalPaise: null,
                problems: ['This size or finish is no longer on sale. Remove it.'],
              },
            ],
          },
          { key: 'none', sellerName: null, seller: null, lines: [] },
        ]}
      />,
    );
    expect(html).toContain('From Kaveri Supplies');
    expect(html).toContain('GSTIN 29AAECK1234M1Z2');
    expect(html).toContain('Arrives by 20 Oct 2026');
    expect(html).toContain('href="/products/statuario-tile?sku=TILE-600"');
    expect(html).toContain('₹4,720');
    expect(html).toContain('₹1,180 a box');
    expect(html).toContain('Quantity (boxes)');
    expect(html).toContain('value="4"');
    expect(html).toContain('aria-label="Remove Statuario tile"');
    expect(html).toContain('No price yet');
    expect(html).toContain('no longer on sale. Remove it.');
    expect(html).toContain('Not sold here now');
    // A line without a product page can be removed, not changed.
    expect(html.split('name="quantity"').length - 1).toBe(1);
    expect(html).toContain(`${shippedBrand.names.product} support`);
  });

  it("names the brand in force on each seller's customer-care line (R2-75)", () => {
    const renamed = { ...shippedBrand, names: { ...shippedBrand.names, product: 'Acme Homes' } };
    const html = renderToStaticMarkup(
      <CartGroups
        brand={renamed}
        groups={[{ key: 'a', sellerName: 'Kaveri Supplies', seller, lines: [] }]}
      />,
    );
    expect(html).toContain('Acme Homes support');
    expect(html).not.toContain(`${shippedBrand.names.product} support`);
  });

  it('adds the quantity priced above, and says what happened', () => {
    const props = {
      productSlug: 'statuario-tile',
      variantId: `var_${ULID('1')}`,
      offerId: `cpi_${ULID('1')}`,
      quantity: 9,
      unit: 'BOX',
      returnTo: '/products/statuario-tile?sku=TILE-600&quantity=9',
    };
    const fresh = renderToStaticMarkup(<AddToCart {...props} notice={undefined} />);
    expect(fresh).toContain('Add 9 boxes to cart');
    expect(fresh).not.toContain('role="status"');
    const added = renderToStaticMarkup(<AddToCart {...props} notice="added_guest" />);
    expect(added).toContain('role="status"');
    expect(added).toContain('href="/cart"');
    const full = renderToStaticMarkup(<AddToCart {...props} notice="guest_full" />);
    expect(full).toContain('role="alert"');
    expect(full).not.toContain('View cart');
  });

  it('asks for an address with who takes the goods, their mobile and the floor', () => {
    const blank = renderToStaticMarkup(<AddressFields required />);
    expect(blank).toContain('Who takes the goods');
    expect(blank).toContain('name="contactPhone"');
    expect(blank).toContain('name="floorNote"');
    expect(blank).not.toContain('name="label"');
    const filled = renderToStaticMarkup(
      <AddressFields
        withLabel
        values={{ label: 'Site', line1: '12, 4th Cross', contactPhone: '9123456780' }}
      />,
    );
    expect(filled).toContain('value="Site"');
    expect(filled).toContain('value="12, 4th Cross"');
  });
});

const checkout = (status: Checkout['status'], orders = [shopOrder()]): Checkout => ({
  id: `chk_${ULID('1')}`,
  status,
  city: 'Bengaluru',
  pincode: '560038',
  projectId: null,
  clientLabel: null,
  projectLabel: null,
  pickupLocationIds: [],
  emiPlan: null,
  deposit: null,
  payWith: 'checkout',
  buyer: null,
  delivery: { contactName: 'Meera Iyer', contactPhone: '9123456780', floor: null, note: null },
  totals: {
    taxablePaise: '480000',
    gstPaise: '86400',
    goodsPaise: '566400',
    freightPaise: '20000',
    freightGstPaise: '3600',
    totalPaise: '590000',
    discountPaise: '0',
    installationPaise: '0',
    payPaise: '590000',
  },
  promotions: [],
  installations: [],
  expiresAt: '2026-10-17T06:30:00.000Z',
  paidAt: null,
  orders,
  createdAt: '2026-10-17T06:00:00.000Z',
});

describe('who sells (consumer-protection-2026.md CP1, CP3)', () => {
  const card = (over: Partial<SellerFacts>) =>
    renderToStaticMarkup(<SellerCard seller={{ ...seller, ...over }} brand={shippedBrand} />);

  it('names the GSTIN, else the Udyam number, else that the seller is not GST-registered', () => {
    expect(card({})).toContain('GSTIN 29AAECK1234M1Z2');
    const udyam = card({ gstin: '', udyamNumber: 'UDYAM-KA-03-0001234' });
    expect(udyam).toContain('Not GST-registered · Udyam UDYAM-KA-03-0001234');
    expect(udyam).not.toContain('GSTIN');
    expect(card({ gstin: '' })).toContain('Not GST-registered');
  });

  it('shows the seller’s own care contact when given, and our support desk always', () => {
    const own = card({ carePhone: '080 4000 1234', careEmail: 'care@kaveri.example' });
    expect(own).toContain('Customer care: 080 4000 1234, care@kaveri.example, or');
    expect(own).toContain(`${shippedBrand.names.product} support`);
    const ours = card({});
    expect(ours).toMatch(
      new RegExp(
        `Customer care: <a [^>]*href="[^"]*/support"[^>]*>${shippedBrand.names.product} support`,
      ),
    );
  });
});

describe('an order', () => {
  it('asks for the payment while it is open, says when it lapsed, and offers buying again once paid', () => {
    const open = renderToStaticMarkup(<CheckoutPayment checkout={checkout('pending_payment')} />);
    expect(open).toContain('Pay ₹5,900 by 17 Oct, 12:00 pm');
    expect(renderToStaticMarkup(<CheckoutPayment checkout={checkout('lapsed')} />)).toContain(
      'Not paid in time',
    );
    expect(renderToStaticMarkup(<CheckoutPayment checkout={checkout('paid')} />)).toBe('');
    expect(renderToStaticMarkup(<Reorder checkout={checkout('paid')} />)).toContain(
      'Buy these again',
    );
    expect(renderToStaticMarkup(<Reorder checkout={checkout('lapsed')} />)).toBe('');
  });

  it('says the business’s lender is paying a trade credit order, with no pay button (R2-20)', () => {
    const lender = renderToStaticMarkup(
      <CheckoutPayment checkout={{ ...checkout('pending_payment'), payWith: 'trade_credit' }} />,
    );
    expect(lender).toContain('Your lender is paying ₹5,900');
    expect(lender).toContain('trade credit');
    expect(lender).not.toContain('Pay ₹5,900');
  });

  it('offers no payment for an order placed on the supplier’s credit while it is confirmed', () => {
    const onCredit = renderToStaticMarkup(
      <CheckoutPayment checkout={{ ...checkout('pending_payment'), payWith: 'supplier_credit' }} />,
    );

    expect(onCredit).toContain('Placed on your supplier’s credit');
    expect(onCredit).toContain('We are confirming it with the supplier');
    expect(onCredit).not.toContain('Pay ₹5,900');
    expect(onCredit).not.toContain('Waiting for you');
  });

  it('shows a delivered part with its tracking, money, papers and what can be done now', () => {
    const html = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({
          sellerCard: seller,
          shipment: {
            id: 'shp_1',
            status: 'delivered',
            awb: 'MOCK123',
            vehicleClass: 'three_wheeler',
            pickupDate: '2026-10-16',
            promisedDate: '2026-10-17',
            ewayBillNumber: null,
            deliveredAt: '2026-10-17T04:00:00.000Z',
            proof: 'photo',
          },
          invoices: [
            {
              id: 'inv_1',
              number: 'SP/2627/000001',
              kind: 'supply',
              totalPaise: '566400',
              issuedAt: '2026-10-16T04:00:00.000Z',
              document: { id: 'med_1', status: 'ready', url: 'https://media.example/inv.pdf' },
            },
          ],
          proofPhotos: [{ id: 'med_2', status: 'ready', url: 'https://media.example/pod.jpg' }],
        })}
      />,
    );
    expect(html).toContain('From Kaveri Supplies');
    expect(html).toContain('Delivered');
    expect(html).toContain('Tracking number');
    expect(html).toContain('MOCK123');
    expect(html).toContain('Tax invoice SP/2627/000001');
    expect(html).toContain('Delivery with GST');
    expect(html).toContain('Everything arrived: confirm delivery');
    expect(html).toContain('Return something');
    expect(html).toContain('Arrived damaged or short?');
    expect(html).not.toContain('Cancel this part');
    expect(html).toContain('Statuario tile 600 x 600');
    expect(html).toContain('aria-current="step"');
  });

  it('offers cancelling before dispatch, and nothing to do once refunded', () => {
    const paid = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({ status: 'paid', deliveredAt: null, claimBy: null, returnBy: null })}
      />,
    );
    expect(paid).toContain('Cancel this part of the order');
    expect(paid).toContain('Cancel and refund ₹5,900');
    expect(paid).not.toContain('Return something');
    const refunded = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({
          status: 'refunded',
          deliveryMode: 'seller',
          claimBy: null,
          returnBy: null,
          refunds: [
            {
              cause: 'cancelled',
              amountPaise: '590000',
              requestedAt: '2026-10-16T04:00:00.000Z',
              expectedBy: '2026-10-25',
              refundedAt: null,
            },
          ],
        })}
      />,
    );
    expect(refunded).toContain('Cancelled: ₹5,900 on its way back');
    expect(refunded).toContain('By Kaveri Supplies, delivery included');
    expect(refunded).not.toContain('<details');
    expect(refunded).not.toContain('aria-current="step"');
  });

  it('shows an open return with its pickup and lets it be withdrawn, and a claim’s outcome', () => {
    const returning = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({
          status: 'returning',
          return: shopReturn({
            pickup: {
              id: 'shp_2',
              status: 'booked',
              awb: null,
              vehicleClass: null,
              pickupDate: '2026-10-18',
              promisedDate: '2026-10-19',
              ewayBillNumber: null,
              deliveredAt: null,
              proof: null,
            },
          }),
        })}
      />,
    );
    expect(returning).toContain('Your return (arrived damaged, a refund)');
    expect(returning).toContain('Pickup booked with the carrier, on 18 Oct 2026');
    expect(returning).toContain('Withdraw the return');
    const claimed = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({
          status: 'claimed',
          claim: {
            id: 'mcl_1',
            status: 'accepted',
            description: 'Two boxes arrived cracked.',
            lines: [{ lineNo: 1, quantity: 2 }],
            refundPaise: '236000',
            contributionPaise: '0',
            decisionNote: null,
            decidedAt: '2026-10-17T05:00:00.000Z',
            createdAt: '2026-10-17T04:30:00.000Z',
          },
        })}
      />,
    );
    expect(claimed).toContain('Accepted: ₹2,360 back to you.');
    expect(claimed).not.toContain('Withdraw the return');
  });
});
