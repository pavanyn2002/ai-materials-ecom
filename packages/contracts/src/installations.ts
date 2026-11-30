// The installation add-on's shapes (installation.md; editions.md §5 L1): what Commerce's checkout
// and Projects' quick jobs pass each other across the link, so neither product imports the other.

/** The checkout's site: the job's address and place of supply. */
export interface InstallationSite {
  addressId: string;
  city: string;
  pincode: string;
  siteStateCode: string;
}

/** A package priced for the line, as Catalogue's quote will freeze it (N2). */
export interface PricedInstallation {
  packageId: string;
  serviceCode: string;
  snapshot: {
    packageName: string;
    quantity: string;
    unit: string;
    /** `levyPaise`: the levies besides GST in its price (R3-15), absent as shipped. */
    totals: { taxablePaise: string; gstPaise: string; levyPaise?: string };
  };
}

/** An installation priced and checked before the checkout's transaction (ADR-0023). */
export interface PreparedInstallation {
  jobId: string;
  customerId: string;
  site: InstallationSite;
  serviceCode: string;
  minutes: number;
  snapshot: { packageName: string; quantity: string; unit: string };
  amounts: { amountPaise: bigint; gstPaise: bigint; taxablePaise: bigint };
  fee: { feePaise: bigint; feeGstPaise: bigint };
  /** What its hold takes: the quote's total and the platform fee with its GST. */
  holdPaise: bigint;
}
