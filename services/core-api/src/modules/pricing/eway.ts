// The e-way bill rule (Rule 138 of the CGST Rules; materials-orders.md C4, Q5): Commerce refuses
// to dispatch and Logistics to book a consignment above the threshold without one. Here so both
// modules read one rule and neither imports the other's (logistics.md §6). The threshold is the
// `tax.eway.threshold_paise` setting at the movement's instant and origin (settings.ts).

/** An e-way bill number has twelve digits. */
export const EWAY_BILL_PATTERN = /^\d{12}$/;

/** Whether a consignment of this value (taxable value plus GST) needs an e-way bill: above it. */
export const ewayBillRequired = (valuePaise: bigint, thresholdPaise: bigint): boolean =>
  valuePaise > thresholdPaise;
