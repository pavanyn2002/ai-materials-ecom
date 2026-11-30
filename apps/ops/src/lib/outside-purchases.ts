// A business's outside purchases as Ops read them (docs/design/off-platform-purchases.md O-V2;
// FG-23): the words for an order's state, a payment's mode and a finding's code. Pure.
export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
export const OUTSIDE_PO_ID = /^opo_[0-9A-HJKMNP-TV-Z]{26}$/;

export const OUTSIDE_STATUS: Readonly<Record<'draft' | 'issued' | 'closed' | 'cancelled', string>> =
  {
    draft: 'Draft',
    issued: 'Issued',
    closed: 'Closed',
    cancelled: 'Cancelled',
  };

export const PAYMENT_MODE: Readonly<Record<string, string>> = {
  neft: 'NEFT',
  rtgs: 'RTGS',
  imps: 'IMPS',
  upi: 'UPI',
  cheque: 'Cheque',
  cash: 'Cash',
  other: 'Other',
};

export const FINDING: Readonly<Record<string, string>> = {
  qty_over_ordered: 'Billed more than ordered',
  qty_over_received: 'Billed more than received',
  price: 'Price differs from the order',
  tax: 'GST differs from the order',
  freight: 'Freight differs from the order',
  duplicate_invoice: 'Invoice number on another order of the supplier',
  issued_conflict: 'A second tax invoice',
  receipt_missing: 'Nothing recorded as received',
};

export const MATCH_STATUS: Readonly<Record<string, string>> = {
  not_applicable: 'Not compared',
  awaiting_documents: 'Waiting for the invoice',
  awaiting_receipt: 'Waiting for the goods',
  matched: 'Matched',
  exceptions: 'Differences found',
};
