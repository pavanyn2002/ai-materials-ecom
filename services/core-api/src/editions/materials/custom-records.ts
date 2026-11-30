// Materials' records that take custom fields (adaptability.md §6.1; src/custom-records.ts lists
// the shared ones and places these).
import type { CustomRecordType } from '../../modules/customise';
import { ORDER_STATUSES, SELLER_VISIBLE } from '../../modules/commerce';

export const MATERIALS_CUSTOM_RECORDS: readonly CustomRecordType[] = [
  {
    // Project and marketplace orders: the seller is the order's vendor audience.
    name: 'materials_orders',
    label: 'Orders',
    idColumn: 'id',
    stateColumn: 'status',
    states: ORDER_STATUSES,
    serviceColumn: null,
    placeColumns: { city: 'city', pincode: 'pincode' },
    subjectColumn: 'customer_id',
    customerColumn: 'customer_id',
    vendorOrgColumn: 'seller_org_id',
    // A seller's orders (materials-orders.md §5): read and manage, once paid (C3).
    vendorRead: 'org:orders:read',
    vendorWrite: 'org:orders:manage',
    vendorStates: SELLER_VISIBLE,
    staffRead: 'commerce:read',
    staffWrite: 'commerce:manage',
  },
];
