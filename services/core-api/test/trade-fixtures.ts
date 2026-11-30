// Shared set-up for the trade account tests (docs/design/trade-accounts.md).

/** A design firm registered for GST in Karnataka, as its owner applies to Network. */
export const DESIGN_FIRM = {
  legalName: 'Nagu Design Studio Private Limited',
  businessType: 'private_limited',
  pan: 'AAFCN1234D',
  gstClassification: 'registered',
  gstin: '29AAFCN1234D1Z5',
  suppliesMaterials: false,
  profession: 'interior_designer',
  registeredAddress: {
    line1: '7 Lavelle Road',
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560001',
  },
} as const;

/** How Network writes the firm's registered address on one line, as its invoices print it. */
export const DESIGN_FIRM_ADDRESS = '7 Lavelle Road, Bengaluru, KA 560001';
