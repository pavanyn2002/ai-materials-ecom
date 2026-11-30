// Project materials' fixtures (materials-orders.md): a list's items with sellers' offers, and an
// order in each state, for materials.test.tsx and materials-list.test.tsx.
type ListItem = import('../src/lib/account/materials').ListItem;
type Order = import('../src/lib/account/materials').Order;
type MaterialsList = import('../src/lib/account/materials').MaterialsList;

export const ULID = '0'.repeat(26);
export const SELLER_A = `org_${'A'.repeat(26)}`;
export const SELLER_B = `org_${'B'.repeat(26)}`;
export const NOW = new Date('2026-10-16T06:00:00.000Z');

export const offer = (sellerOrgId: string, pricePaise: string, overrides: object = {}) => ({
  priceItemId: `cpi_${ULID}`,
  sellerOrgId,
  sellerName: sellerOrgId === SELLER_A ? 'Kaveri Supplies' : 'Deccan Traders',
  pricePaise,
  unit: 'BOX' as const,
  minQuantity: 1,
  gstRateBps: 1800 as number | null,
  ...overrides,
});

export function item(overrides: Partial<ListItem> = {}): ListItem {
  return {
    id: `mli_${ULID}`,
    variantId: `var_${ULID}`,
    sku: 'TILE-600-GRY',
    title: 'Grey floor tile',
    quantity: 12,
    ordered: 0,
    note: null,
    addedByKind: 'customer',
    offers: [offer(SELLER_A, '100000')],
    createdAt: '2026-10-15T04:30:00.000Z',
    ...overrides,
  };
}

/** Who sells (compliance.md K3), as core-api sends it with the list and the order. */
export const seller = {
  orgId: SELLER_A,
  legalName: 'Kaveri Building Supplies Pvt Ltd',
  gstin: '29AAECK1234M1Z2',
  address: '14 Old Madras Road, Bengaluru, KA 560016',
  udyamNumber: null,
  carePhone: null,
  careEmail: null,
  rating: { average: 4.5, count: 2 },
};

export const list = (items: ListItem[], editable = true): MaterialsList => ({
  projectId: `prj_${ULID}`,
  city: 'Bengaluru',
  editable,
  items,
  sellers: [seller],
});

export const line = {
  lineNo: 1,
  listItemId: `mli_${ULID}`,
  variantId: `var_${ULID}`,
  sku: 'TILE-600-GRY',
  description: 'Grey floor tile',
  hsn: '69072100',
  unit: 'BOX',
  quantity: 12,
  unitPricePaise: '100000',
  taxablePaise: '1200000',
  gstRateBps: 1800,
  gstPaise: '216000',
  totalPaise: '1416000',
};

export function order(overrides: Partial<Order> = {}): Order {
  return {
    id: `mto_${ULID}`,
    projectId: `prj_${ULID}`,
    status: 'paid',
    seller: { orgId: SELLER_A, name: 'Kaveri Supplies' },
    city: 'Bengaluru',
    pincode: '560038',
    lines: [line],
    money: {
      taxablePaise: '1200000',
      gstPaise: '216000',
      amountPaise: '1416000',
      interstate: false,
    },
    ewayBillRequired: false,
    wantedBy: '2026-10-20',
    promisedDate: null,
    confirmedAt: null,
    invoiceNumber: null,
    ewayBillNumber: null,
    ewayBillValidUntil: null,
    ewayBillGenerated: false,
    dispatchedAt: null,
    deliveredAt: null,
    acknowledgedAt: null,
    releaseAt: null,
    claimBy: null,
    releasedAt: null,
    cancelReason: null,
    cancelledBy: null,
    claim: null,
    createdAt: '2026-10-15T04:30:00.000Z',
    siteNote: 'Third floor, use the service lift',
    receivedBy: null,
    sellerCard: seller,
    proofPhotos: [],
    invoices: [],
    ...overrides,
  };
}

export const delivered = (overrides: Partial<Order> = {}) =>
  order({
    status: 'delivered',
    invoiceNumber: 'SP/2026-27/0001',
    dispatchedAt: '2026-10-15T05:00:00.000Z',
    deliveredAt: '2026-10-16T04:00:00.000Z',
    releaseAt: '2026-10-23T04:00:00.000Z',
    claimBy: '2026-10-18T04:00:00.000Z',
    receivedBy: 'Ravi',
    ...overrides,
  });
