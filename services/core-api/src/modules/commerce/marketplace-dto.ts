// How carts, checkouts and seller orders look on the wire (docs/design/marketplace-orders.md §4):
// the customer sees each seller's part with its shipment, refunds and their expected dates; the
// seller its own part (the site only when it delivers itself); Ops all of it. The site's contact
// is personal data: shown to the customer, the delivering seller and Ops only.
import { IsoDate, Paise } from '@platform/http';
import { z } from 'zod';
import { QUICK_JOB_STATUSES } from '@platform/contracts/statuses';
import {
  PICKUP_STATES,
  SHIPMENT,
  pickupView,
  type ShipmentStatus,
  VEHICLE_CLASSES,
  type PickupFacts,
  type VehicleClass,
} from '../logistics';
import {
  COUPON_REFUSALS,
  LEVY_COMPUTATIONS,
  type Evaluation,
  type SellerEvaluation,
} from '../pricing';
import type { BuyerNotice, CartBuyer } from './cart-buyer';
import { FreightExplainedDto, freightOut } from './fulfilment-dto';
import { freezeFreight } from './fulfilment-rules';
import type { ConsignmentQuote, PricedCart } from './checkout-pricing';
import { LINE_PROBLEMS } from './checkout-pricing';
import { COUNTER_PICKUP_STATES, counterPickupView } from './pickup-rules';
import { INSTALLATION_UNAVAILABLE } from './installation-rules';
import { withGst } from './offer-rules';
import type { InstallationJob, InstallationOffer } from './installations';
import {
  CHECKOUT_STATUSES,
  DELIVERY_MODES,
  isSampleKey,
  lineKey,
  refundExpectedBy,
  RETURN_OUTCOMES,
  RETURN_KINDS,
  RETURN_REASONS,
  RETURN_STATUSES,
  returnDeadline,
} from './checkout-rules';
import {
  ClaimDto,
  NO_MONEY,
  OrderLineDto,
  orderLineLevies,
  type ReleaseReads,
  SellerMoney,
  sellerMoney,
  When,
} from './dto';
import {
  FrozenBasisDto,
  frozenBasisOut,
  NextLevelDto,
  nextLevelOut,
  PriceBasisDto,
  priceBasisOut,
} from './price-level-dto';
import {
  siteAddressOf,
  type CommercePorts,
  type OrderInvoice,
  type OrderInvoices,
  type TradeBuyer,
} from './ports';
import { CLAIM_STATUSES, claimDeadline, contributionOf, ORDER_STATUSES } from './rules';
import { SAMPLE_REFUND_CLOSED_REASONS, SAMPLE_REFUND_STATUSES, SAMPLE_UNIT } from './sample-rules';
import type { Claim, MaterialsOrder } from './schema';
import type { Checkout, Return } from './schema-marketplace';
import type { SampleRefund } from './schema-samples';
import { sellerCards, SellerCardDto } from './seller-card';
import { SharedTripOfferDto, sharedTripOfferOut } from './shared-transport-dto';
import { ConsignmentTransportDto, consignmentTransportOut } from './transport-dto';

/** A levy besides GST on a line (adaptability.md §4.2; R3-15), with the rows it came from. */
const LevyLineDto = z.object({
  code: z.string(),
  computation: z.enum(LEVY_COMPUTATIONS),
  rateBps: z.number().int(),
  specificPaise: Paise.nullable(),
  uqc: z.string().nullable(),
  basePaise: Paise,
  amountPaise: Paise,
  rateId: z.string(),
  settingRowId: z.string().nullable(),
});
const iso = (d: Date | null) => d?.toISOString() ?? null;
const File = z.object({
  id: z.string(),
  status: z
    .string()
    .describe(
      'The file’s media state, or missing (deleted) once it is gone; read through a port, so a string',
    ),
  url: z.string().nullable(),
});

export const MarketplaceStatus = z.enum(ORDER_STATUSES);

const BUYER_NOTICES = ['not_a_member', 'not_verified'] as const;

/** A business a customer may buy for (trade-accounts.md T1). */
const TradeBuyerDto = z.object({
  orgId: z.string(),
  /** `seller` only as a brand's authorised dealer (supply-chain.md S4). */
  kind: z.enum(['trade_buyer', 'vendor', 'seller']),
  legalName: z.string(),
  gstin: z.string().nullable(),
  /** The tier its lines are priced at; null buys at list prices (T2). */
  tier: z.string().nullable(),
});

/** Whom the cart is bought for, and whom the customer may choose. */
export const CartBuyerDto = z.object({
  /** The business chosen; null buys for the customer themselves. */
  orgId: z.string().nullable(),
  /** Why the chosen business prices at list now: the customer left it, or it is not verified. */
  notice: z.enum(BUYER_NOTICES).nullable(),
  options: z.array(TradeBuyerDto),
});

/** A promotion applied to a cart or a checkout, and what it takes off. */
const AppliedPromotionDto = z.object({
  promotionId: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  amountPaise: Paise,
});

/** A cart line's installation (installation.md §4): its price ticked or not, or why not now. */
const CartInstallationDto = z.object({
  selected: z.boolean(),
  packageName: z.string(),
  /** In the package's unit, e.g. `186.01` sq ft; null when it does not convert. */
  quantity: z.string().nullable(),
  unit: z.string(),
  /** What it costs, the platform fee included; null while not available. */
  amountPaise: Paise.nullable(),
  /**
   * CP7 (consumer-protection-2026.md): `amountPaise` in its lines, the work with GST and
   * {Brand}'s platform fee with its GST; null while not available.
   */
  workPaise: Paise.nullable().optional(),
  feePaise: Paise.nullable().optional(),
  unavailable: z.enum(INSTALLATION_UNAVAILABLE).nullable(),
});

/** An installation bought with the checkout: its quick job (installation.md §4). */
const CheckoutInstallationDto = z.object({
  jobId: z.string(),
  orderId: z.string(),
  variantId: z.string(),
  packageName: z.string(),
  quantity: z.string(),
  unit: z.string(),
  amountPaise: Paise,
  status: z.enum(QUICK_JOB_STATUSES),
  startsAt: When.nullable(),
});

export const CartDto = z.object({
  lines: z.array(
    z.object({
      /** A sample from the sample box (samples.md S2): one, at the seller's sample price. */
      sample: z.boolean(),
      variantId: z.string(),
      sku: z.string().nullable(),
      title: z.string().nullable(),
      /** The product's storefront page, for a link and its picture. */
      productSlug: z.string().nullable(),
      offerId: z.string(),
      sellerOrgId: z.string().nullable(),
      sellerName: z.string().nullable(),
      locationId: z.string().nullable(),
      quantity: z.number().int(),
      unit: z.string().nullable(),
      unitPricePaise: Paise.nullable(),
      /** One unit at its list price with GST, as checkout prices it (R2-73); null without a rate. */
      unitWithGstPaise: Paise.nullable(),
      mrpPaise: Paise.nullable(),
      gstRateBps: z.number().int().nullable(),
      minQuantity: z.number().int().nullable(),
      maxQuantity: z.number().int().nullable(),
      /**
       * The line's one discount off the offer's price (price-levels.md L4): the seller's price
       * level or the buyer's trade price, whichever is larger; 0 at list prices.
       */
      tierDiscountBps: z.number().int(),
      /** Why the line costs what it does (L4), with the level's name; always sent. */
      priceBasis: PriceBasisDto.optional(),
      /** The next level by quantity and what it saves (L7); null without one. */
      nextLevel: NextLevelDto.nullable().optional(),
      /** The goods line as Pricing prices it, once the whole cart can be bought. */
      discountPaise: Paise.nullable(),
      taxablePaise: Paise.nullable(),
      gstPaise: Paise.nullable(),
      totalPaise: Paise.nullable(),
      /** The promotions' share of this line (promotions.md §4); 0 without one. */
      promotionPaise: Paise,
      /**
       * Its seller's own discount before GST (seller-promotions.md S4), already out of the
       * taxable value and the total; absent without one.
       */
      sellerDiscountPaise: Paise.optional(),
      /**
       * Its levies besides GST and their sum (R3-15), in `totalPaise`; absent without one, as
       * while GST is the only levy in force. Its order, invoice and refunds carry them (R3-16).
       */
      levies: z.array(LevyLineDto).optional(),
      levyPaise: Paise.optional(),
      /** The promise per item (PRD §5.2): its consignment's, with an address. */
      promisedDate: IsoDate.nullable(),
      problems: z.array(z.enum(LINE_PROBLEMS)),
      /** Installation for the line (installation.md N1); null when its category takes none. */
      installation: CartInstallationDto.nullable(),
    }),
  ),
  /** One per seller and origin (Q2), with an address: its freight and promise. */
  consignments: z.array(
    z.object({
      sellerOrgId: z.string(),
      locationId: z.string().nullable(),
      /** The seller's samples: delivered free (samples.md S3, S4). */
      sample: z.boolean(),
      deliveryMode: z.enum(DELIVERY_MODES),
      /** The buyer may collect it from this location instead (trade-extras.md E4, Q4). */
      pickupOffered: z.boolean(),
      serviceable: z.boolean(),
      freightPaise: Paise,
      freightGstPaise: Paise,
      promisedDate: IsoDate.nullable(),
      /** The vehicle the carrier sends for it (pickup-otp.md P7); null when the seller delivers. */
      vehicleClass: z.enum(VEHICLE_CLASSES).nullable(),
      /**
       * Where it ships from (purchasing.md P14): the seller's location's place; null for a
       * city-wide offer, which its seller delivers itself. Always sent; optional for older readers.
       */
      origin: z.object({ city: z.string(), pincode: z.string() }).nullable().optional(),
      /**
       * Its freight explained before payment (supplier-fulfilment.md F2): the carriage, the
       * unloading the site's facts add to it (in `freightPaise`), or why unloading is left out,
       * and whether the vehicle sent reaches the site. Absent for samples and without an address.
       */
      freight: FreightExplainedDto.optional(),
      /**
       * buyer-transport.md T10 (TD-30): the ways its seller's card offers, each with its price,
       * earliest slot and check or why not, the one priced and a choice not on offer. Absent for
       * a seller without a card in force, samples, a pickup and without an address.
       */
      transport: ConsignmentTransportDto.optional(),
      /**
       * This commitment's own money (P14): what the buyer commits to this supplier from this
       * origin, as its seller order will state it. Null while the cart cannot be priced.
       */
      totals: z
        .object({
          taxablePaise: Paise,
          gstPaise: Paise,
          goodsPaise: Paise,
          freightPaise: Paise,
          freightGstPaise: Paise,
          totalPaise: Paise,
        })
        .nullable()
        .optional(),
    }),
  ),
  /** Null while a line has a problem or no address was given for the freight. */
  totals: z
    .object({
      taxablePaise: Paise,
      gstPaise: Paise,
      goodsPaise: Paise,
      freightPaise: Paise,
      freightGstPaise: Paise,
      totalPaise: Paise,
      /** The levies besides GST in `goodsPaise` (R3-15); absent without one. */
      levyPaise: Paise.optional(),
    })
    .nullable(),
  sellers: z.array(SellerCardDto),
  /** The business the cart is priced for (trade-accounts.md T1); null for the customer. */
  buyer: TradeBuyerDto.nullable(),
  /** Set when the business chosen no longer prices the cart; checkout is refused until fixed. */
  buyerNotice: z.enum(BUYER_NOTICES).nullable(),
  /** The promotions the checkout will apply now ({Brand} pays them, promotions.md §4). */
  promotions: z.array(AppliedPromotionDto),
  /**
   * The sellers' own discounts the checkout will apply now (seller-promotions.md S4): already in
   * the lines and totals, each before GST.
   */
  sellerPromotions: z.array(AppliedPromotionDto.extend({ sellerOrgId: z.string() })).optional(),
  /** The coupon typed, and why it does not apply when it does not. */
  coupon: z.object({ code: z.string(), refusal: z.enum(COUPON_REFUSALS).nullable() }).nullable(),
  /** What the promotions take off the total. */
  discountPaise: Paise,
  /** The ticked installations that can be bought, platform fees included (installation.md N3). */
  installationPaise: Paise,
  /**
   * CP7: `installationPaise` in its lines: the work with GST, and {Brand}'s platform fees with
   * their GST.
   */
  installationWorkPaise: Paise.optional(),
  installationFeePaise: Paise.optional(),
  /** What the customer pays: the total less the discount, with installations; null while there is no total. */
  payPaise: Paise.nullable(),
  /** The sample box: how many samples it holds, of at most `max` per order (D22). */
  samples: z.object({ count: z.number().int(), max: z.number().int() }),
  /**
   * shared-transport.md S10 (TD-24): one vehicle for the suppliers that share it, with each
   * supplier's share against its own freight, or why it is not on offer; `applied` when the cart
   * was priced with it (`shared=1`). Null while the pilot does not apply to the cart.
   */
  sharedTrip: SharedTripOfferDto.nullable().optional(),
});

/**
 * A sample line's fee (samples.md S5, S6): waiting for the product's order (until `windowEndsAt`,
 * 90 days after delivery), then due, requested and refunded to source. `not_qualifying` (the
 * product order's cap left no room, or the customer belongs to the seller) and `not_refundable`
 * (nothing the customer paid was left to refund) are final, with `closedReason`.
 */
const SampleRefundDto = z.object({
  lineNo: z.number().int(),
  variantId: z.string(),
  status: z.enum(SAMPLE_REFUND_STATUSES),
  /** What the customer paid for the sample, with GST. */
  amountPaise: Paise,
  /** What comes back once due: the fee, or less under the product order's cap (S7, S8). */
  refundPaise: Paise.nullable(),
  closedReason: z.enum(SAMPLE_REFUND_CLOSED_REASONS).nullable(),
  deliveredAt: When,
  windowEndsAt: When,
  /** The product's seller order whose delivery made the fee due. */
  productOrderId: z.string().nullable(),
  requestedAt: When.nullable(),
  expectedBy: IsoDate.nullable(),
  refundedAt: When.nullable(),
});

const sampleRefundOut = (r: SampleRefund, refundDays: number): z.infer<typeof SampleRefundDto> => ({
  lineNo: r.lineNo,
  variantId: r.variantId,
  status: r.status,
  amountPaise: String(r.amountPaise),
  refundPaise: r.refundPaise === null ? null : String(r.refundPaise),
  closedReason: r.closedReason,
  deliveredAt: r.deliveredAt.toISOString(),
  windowEndsAt: r.windowEndsAt.toISOString(),
  productOrderId: r.productOrderId,
  requestedAt: iso(r.requestedAt),
  expectedBy: r.requestedAt ? refundExpectedBy(r.requestedAt, refundDays) : null,
  refundedAt: iso(r.refundedAt),
});

const ShipmentDto = z.object({
  id: z.string(),
  status: z.enum(SHIPMENT.states),
  awb: z.string().nullable(),
  pickupDate: IsoDate,
  promisedDate: IsoDate,
  ewayBillNumber: z.string().nullable(),
  deliveredAt: When.nullable(),
  proof: z.enum(['photo', 'otp']).nullable(),
  /** The vehicle the carrier sends (pickup-otp.md P7); null before R2-55. */
  vehicleClass: z.enum(VEHICLE_CLASSES).nullable(),
});

/** The driver's pickup code at the seller's door (pickup-otp.md §4); never the code. */
const PickupDto = z.object({
  shipmentId: z.string(),
  required: z.boolean(),
  state: z.enum(PICKUP_STATES),
  expiresAt: When.nullable(),
  attemptsLeft: z.number().int(),
  issuesLeft: z.number().int(),
  confirmedAt: When.nullable(),
});

export const ReturnDto = z.object({
  id: z.string(),
  /** A customer's return, or a shortfall credit with no pickup (TD-11, returns.md R2). */
  kind: z.enum(RETURN_KINDS),
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(RETURN_REASONS),
  outcome: z.enum(RETURN_OUTCOMES),
  lines: z.array(z.object({ lineNo: z.number().int(), quantity: z.number().int() })),
  /** What reaches the customer. */
  refundPaise: Paise,
  /** What goes back to {Brand} for a promotion on the returned lines (promotions.md P5). */
  contributionPaise: Paise,
  /** The pickup from the site, while the platform carries it. */
  pickup: ShipmentDto.nullable(),
  receivedAt: When.nullable(),
  refundRequestedAt: When.nullable(),
  refundedAt: When.nullable(),
  replacedAt: When.nullable(),
  settledAt: When.nullable(),
  withdrawnAt: When.nullable(),
  createdAt: When,
});

/** M9: a refund to source, with when it is expected. */
const RefundDto = z.object({
  cause: z.enum(['cancelled', 'returned', 'claim']),
  amountPaise: Paise,
  requestedAt: When.nullable(),
  expectedBy: IsoDate.nullable(),
  refundedAt: When.nullable(),
});

const MoneyDto = z.object({
  taxablePaise: Paise,
  gstPaise: Paise,
  /** The goods' levies besides GST (R3-16), in `goodsPaise`; absent without one. */
  levyPaise: Paise.optional(),
  /** The goods with GST and any levies. */
  goodsPaise: Paise,
  freightPaise: Paise,
  freightGstRateBps: z.number().int(),
  freightGstPaise: Paise,
  /** What its hold holds: goods and freight (M2). */
  totalPaise: Paise,
  /** What {Brand} paid of it for a promotion (promotions.md P2); the customer paid the rest. */
  promotionPaise: Paise,
  interstate: z.boolean(),
});

const SellerOrderBase = z.object({
  id: z.string(),
  checkoutId: z.string(),
  status: MarketplaceStatus,
  seller: z.object({ orgId: z.string(), name: z.string() }),
  deliveryMode: z.enum(DELIVERY_MODES),
  /** A seller order of samples only (samples.md S3): free delivery, never returnable. */
  sample: z.boolean(),
  city: z.string(),
  pincode: z.string(),
  lines: z.array(
    OrderLineDto.extend({
      sample: z.boolean(),
      /** False for a sample (D22): a return of it is refused. */
      returnable: z.boolean(),
      /**
       * The seller's own promotions' discount before GST (seller-promotions.md S5): the taxable
       * value is already net of it, and the seller's invoice records it. Absent without one.
       */
      sellerDiscountPaise: Paise.optional(),
      /** What discounted the line, as frozen at checkout (price-levels.md L6); absent at list. */
      priceBasis: FrozenBasisDto.optional(),
    }),
  ),
  money: MoneyDto,
  ewayBillRequired: z.boolean(),
  promisedDate: IsoDate.nullable(),
  /** When a job's buyer wants the goods (procurement.md V4); null for a shop purchase. */
  wantedBy: IsoDate.nullable(),
  /** M4: the seller accepts by then. */
  acceptBy: When.nullable(),
  acceptedAt: When.nullable(),
  invoiceNumber: z.string().nullable(),
  ewayBillNumber: z.string().nullable(),
  /** A generated e-way bill's validity (gst-services.md); null for the seller's own. */
  ewayBillValidUntil: When.nullable(),
  /** The number was generated by the platform (G3), not given by the seller. */
  ewayBillGenerated: z.boolean(),
  dispatchedAt: When.nullable(),
  deliveredAt: When.nullable(),
  acknowledgedAt: When.nullable(),
  releaseAt: When.nullable(),
  /** R1-11's claim window (SVC-5). */
  claimBy: When.nullable(),
  /** Q8: returns are asked for until then. */
  returnBy: When.nullable(),
  releasedAt: When.nullable(),
  cancelReason: z.string().nullable(),
  cancelledBy: z.string().nullable(),
  /** A pickup order's code at the counter (trade-extras.md E4); never the code. Null otherwise. */
  counterPickup: z
    .object({
      state: z.enum(COUNTER_PICKUP_STATES),
      attemptsLeft: z.number().int(),
      issuesLeft: z.number().int(),
      pickedUpAt: When.nullable(),
    })
    .nullable(),
  shipment: ShipmentDto.nullable(),
  claim: ClaimDto.nullable(),
  return: ReturnDto.nullable(),
  createdAt: When,
});

export const CustomerSellerOrderDto = SellerOrderBase.extend({
  /**
   * The buyer's BOQ rows each line buys (boq.md B8), as frozen at checkout: one line may carry
   * rows of several rooms. The buyer's alone; a seller never sees them.
   */
  boqSources: z.array(
    z.object({
      lineNo: z.number().int(),
      boqId: z.string(),
      rowNo: z.number().int(),
      quantity: z.number().int(),
    }),
  ),
  /** Where a pickup order is collected (trade-extras.md E4); null for a delivery. */
  pickupAt: z
    .object({
      name: z.string(),
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      pincode: z.string(),
    })
    .nullable(),
  refunds: z.array(RefundDto),
  /** Each sample line's fee and whether it came back (samples.md S6); empty for goods. */
  sampleRefunds: z.array(SampleRefundDto),
  /** On the checkout's own page: who sells (K3), proof and invoices; null or empty in lists. */
  sellerCard: SellerCardDto.nullable(),
  proofPhotos: z.array(File),
  invoices: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      kind: z.string(),
      totalPaise: Paise,
      issuedAt: When,
      document: File.nullable(),
    }),
  ),
});

export const CheckoutDto = z.object({
  id: z.string(),
  status: z.enum(CHECKOUT_STATUSES),
  city: z.string(),
  pincode: z.string(),
  /** The job it was bought for (procurement.md V3); null for a shop purchase. */
  projectId: z.string().nullable(),
  /** The buyer's own labels: whom and what it was bought for (trade-extras.md E1). */
  clientLabel: z.string().nullable(),
  projectLabel: z.string().nullable(),
  /** The sellers' locations the buyer collects from (E4). */
  pickupLocationIds: z.array(z.string()),
  /** The business bought for, as its invoices name it (trade-accounts.md T3); null otherwise. */
  buyer: z
    .object({
      orgId: z.string(),
      legalName: z.string(),
      gstin: z.string().nullable(),
      address: z.string().nullable(),
      tier: z.string().nullable(),
    })
    .nullable(),
  delivery: z.object({
    contactName: z.string(),
    contactPhone: z.string(),
    floor: z.string().nullable(),
    note: z.string().nullable(),
  }),
  totals: z.object({
    taxablePaise: Paise,
    gstPaise: Paise,
    /** The goods' levies besides GST (R3-16), in `goodsPaise`; absent without one. */
    levyPaise: Paise.optional(),
    goodsPaise: Paise,
    freightPaise: Paise,
    freightGstPaise: Paise,
    totalPaise: Paise,
    /** What the promotions took off, and what the customer paid (promotions.md §2). */
    discountPaise: Paise,
    /** Its installations' quick jobs, platform fees included (installation.md N3). */
    installationPaise: Paise,
    payPaise: Paise,
  }),
  promotions: z.array(AppliedPromotionDto),
  /** The no-cost EMI plan the customer picked (financing.md §2); null otherwise. */
  emiPlan: z
    .object({
      issuer: z.string(),
      tenureMonths: z.number().int(),
      annualRateBps: z.number().int(),
      monthlyPaise: Paise,
    })
    .nullable(),
  /**
   * How it is paid: the aggregator's checkout, the business's lender (trade-credit.md TC3), or the
   * buyer's bank transfer (material-bank-transfer.md T1).
   */
  payWith: z.enum(['checkout', 'trade_credit', 'bank_transfer', 'supplier_credit']),
  /**
   * partial-payments.md D2 (TD-16): placed with a deposit: what was to pay at checkout, what its
   * supplier orders owed after it, and each such order's share. Null when paid whole. Each
   * order's balance as it stands now is in its payment view.
   */
  deposit: z
    .object({
      percentBps: z.number().int(),
      payNowPaise: Paise,
      balancePaise: Paise,
      orders: z.array(z.object({ orderId: z.string(), depositPaise: Paise, balancePaise: Paise })),
    })
    .nullable(),
  installations: z.array(CheckoutInstallationDto),
  expiresAt: When,
  paidAt: When.nullable(),
  orders: z.array(CustomerSellerOrderDto),
  createdAt: When,
});

export const PaymentDto = z.object({
  checkout: CheckoutDto,
  intentId: z.string(),
  expiresAt: When,
  /** What the payment page needs, from the aggregator through Payments. */
  payment: z.record(z.string(), z.unknown()),
});

export const SellerMarketplaceOrderDto = SellerOrderBase.extend({
  /** The order's own shipment's pickup code, while the platform's carrier collects it. */
  pickupCode: PickupDto.nullable(),
  /** Where the goods are collected: the seller's location. */
  location: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  /** The site and its contact: only when the seller delivers itself (Q12). */
  site: z
    .object({
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      pincode: z.string(),
      contactName: z.string(),
      contactPhone: z.string(),
      floor: z.string().nullable(),
    })
    .nullable(),
  siteNote: z.string().nullable(),
  receivedBy: z.string().nullable(),
  proofPhotoIds: z.array(z.string()),
  /** From delivery: the estimate until the return window ends (D14), then what was paid. */
  ...SellerMoney,
  /** On the order's own page: the seller's goods invoice and credit notes, issued for it. */
  invoices: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      kind: z.string(),
      totalPaise: Paise,
      issuedAt: When,
    }),
  ),
  /** On the order's own page: what the customer sent with a return or a claim. */
  evidence: z
    .object({
      kind: z.enum(['return', 'claim']),
      description: z.string(),
      photos: z.array(File),
    })
    .nullable(),
});

export const OpsSellerOrderDto = SellerMarketplaceOrderDto.extend({
  customerId: z.string(),
  addressId: z.string(),
  intentId: z.string(),
  holdId: z.string(),
  invoiceId: z.string().nullable(),
  creditNoteId: z.string().nullable(),
  shipmentId: z.string().nullable(),
  claimPhotoIds: z.array(z.string()),
  claimRejectRequest: z
    .object({ requestedBy: z.string(), requestedAt: When, note: z.string() })
    .nullable(),
  claimDecidedBy: z.string().nullable(),
  returnPhotoIds: z.array(z.string()),
  sampleRefunds: z.array(SampleRefundDto),
});

/** A shipment as Commerce shows it (Logistics' own view is R1-48's). */
export interface ShipmentFacts extends PickupFacts {
  id: string;
  status: ShipmentStatus;
  awb: string | null;
  pickupDate: string;
  promisedDate: string;
  ewayBillNumber: string | null;
  deliveredAt: Date | null;
  podMethod: 'photo' | 'otp' | null;
  vehicleClass: VehicleClass | null;
}

const shipmentOut = (s: ShipmentFacts | undefined): z.infer<typeof ShipmentDto> | null =>
  s
    ? {
        id: s.id,
        status: s.status,
        awb: s.awb,
        pickupDate: s.pickupDate,
        promisedDate: s.promisedDate,
        ewayBillNumber: s.ewayBillNumber,
        deliveredAt: iso(s.deliveredAt),
        proof: s.podMethod,
        vehicleClass: s.vehicleClass,
      }
    : null;

/** The seller's view of its shipment's pickup code (pickup-otp.md §4). */
function pickupOut(s: ShipmentFacts | undefined, now: Date): z.infer<typeof PickupDto> | null {
  if (!s) return null;
  const view = pickupView(s, now);
  return {
    shipmentId: s.id,
    ...view,
    expiresAt: iso(view.expiresAt),
    confirmedAt: iso(view.confirmedAt),
  };
}

const claimOut = (claim: Claim | undefined): z.infer<typeof ClaimDto> | null =>
  claim
    ? {
        id: claim.id,
        status: claim.status as (typeof CLAIM_STATUSES)[number],
        description: claim.description,
        lines: claim.lines,
        refundPaise: claim.refundPaise === null ? null : String(claim.refundPaise),
        contributionPaise: String(contributionOf(claim.refundLines)),
        decisionNote: claim.decisionNote,
        decidedAt: iso(claim.decidedAt),
        createdAt: claim.createdAt.toISOString(),
      }
    : null;

const returnOut = (
  row: Return | undefined,
  pickup: ShipmentFacts | undefined,
): z.infer<typeof ReturnDto> | null =>
  row
    ? {
        id: row.id,
        kind: row.kind,
        status: row.status,
        reason: row.reason,
        outcome: row.outcome,
        lines: row.lines,
        refundPaise: String(row.refundPaise),
        contributionPaise: String(contributionOf(row.refundLines)),
        pickup: shipmentOut(pickup),
        receivedAt: iso(row.receivedAt),
        refundRequestedAt: iso(row.refundRequestedAt),
        refundedAt: iso(row.refundedAt),
        replacedAt: iso(row.replacedAt),
        settledAt: iso(row.settledAt),
        withdrawnAt: iso(row.withdrawnAt),
        createdAt: row.createdAt.toISOString(),
      }
    : null;

/** M9: the order's refunds to source, each with its expected date. */
function refundsOf(
  order: MaterialsOrder,
  row: Return | undefined,
  claim: Claim | undefined,
  refundDays: number,
) {
  const refunds: z.infer<typeof RefundDto>[] = [];
  if (order.refundRequestedAt) {
    refunds.push({
      cause: 'cancelled',
      // What reaches the customer; {Brand}'s contribution goes back to {Brand} (P5).
      amountPaise: String(
        order.amountPaise + order.freightPaise + order.freightGstPaise - order.contributionPaise,
      ),
      requestedAt: order.refundRequestedAt.toISOString(),
      expectedBy: refundExpectedBy(order.refundRequestedAt, refundDays),
      refundedAt: iso(order.refundedAt),
    });
  }
  if (row?.refundRequestedAt) {
    refunds.push({
      cause: 'returned',
      amountPaise: String(row.refundPaise),
      requestedAt: row.refundRequestedAt.toISOString(),
      expectedBy: refundExpectedBy(row.refundRequestedAt, refundDays),
      refundedAt: iso(row.refundedAt),
    });
  }
  if (claim?.refundPaise && ['accepted', 'refunded', 'settled'].includes(claim.status)) {
    // Finance refunds an accepted claim with a second approver (R1-11); dated once it lands.
    refunds.push({
      cause: 'claim',
      amountPaise: String(claim.refundPaise),
      requestedAt: iso(claim.decidedAt),
      expectedBy: claim.decidedAt ? refundExpectedBy(claim.decidedAt, refundDays) : null,
      refundedAt: claim.status === 'accepted' ? null : claim.updatedAt.toISOString(),
    });
  }
  return refunds;
}

/** A seller's location as the views show it: Seller Hub its code, a pickup's buyer its address. */
export interface LocationFacts {
  id: string;
  code: string;
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  pincode: string;
}

/** A pickup order's code at the counter (trade-extras.md E4); null for any other. */
function counterPickupOut(order: MaterialsOrder) {
  if (order.deliveryMode !== 'pickup') return null;
  const view = counterPickupView(order);
  return { ...view, pickedUpAt: iso(view.pickedUpAt) };
}

function baseOut(
  order: MaterialsOrder,
  name: string,
  extra: {
    claim?: Claim | undefined;
    returned?: Return | undefined;
    shipments: Map<string, ShipmentFacts>;
  },
  ewayRequired: boolean,
): z.infer<typeof SellerOrderBase> {
  return {
    id: order.id,
    checkoutId: order.checkoutId!,
    status: order.status,
    seller: { orgId: order.sellerOrgId, name },
    deliveryMode: order.deliveryMode!,
    sample: order.sample,
    city: order.city,
    pincode: order.pincode,
    lines: order.lines.map((l) => ({
      sample: l.sample === true,
      returnable: l.sample !== true,
      lineNo: l.lineNo,
      listItemId: l.listItemId,
      variantId: l.variantId,
      sku: l.sku,
      description: l.description,
      hsn: l.hsn,
      unit: l.unit,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      taxablePaise: l.taxablePaise,
      gstRateBps: l.gstRateBps,
      gstPaise: l.gstPaise,
      totalPaise: l.totalPaise,
      ...(l.sellerDiscountPaise ? { sellerDiscountPaise: l.sellerDiscountPaise } : {}),
      ...(l.priceBasis ? { priceBasis: frozenBasisOut(l.priceBasis) } : {}),
      ...orderLineLevies(l),
    })),
    money: {
      taxablePaise: String(order.taxablePaise),
      gstPaise: String(order.gstPaise),
      ...(order.levyPaise > 0n ? { levyPaise: String(order.levyPaise) } : {}),
      goodsPaise: String(order.amountPaise),
      freightPaise: String(order.freightPaise),
      freightGstRateBps: order.freightGstRateBps,
      freightGstPaise: String(order.freightGstPaise),
      totalPaise: String(order.amountPaise + order.freightPaise + order.freightGstPaise),
      promotionPaise: String(order.contributionPaise),
      interstate: order.interstate,
    },
    ewayBillRequired: ewayRequired,
    promisedDate: order.promisedDate,
    wantedBy: order.wantedBy,
    acceptBy: iso(order.acceptBy),
    acceptedAt: iso(order.confirmedAt),
    invoiceNumber: order.invoiceNumber,
    ewayBillNumber: order.ewayBillNumber,
    ewayBillValidUntil: iso(order.ewayBillValidUntil),
    ewayBillGenerated: order.ewayBillGenerated,
    dispatchedAt: iso(order.dispatchedAt),
    deliveredAt: iso(order.deliveredAt),
    acknowledgedAt: iso(order.acknowledgedAt),
    releaseAt: iso(order.releaseAt),
    claimBy: iso(claimDeadline(order)),
    returnBy: iso(returnDeadline(order)),
    releasedAt: iso(order.releasedAt),
    cancelReason: order.cancelReason,
    cancelledBy: order.cancelledBy,
    counterPickup: counterPickupOut(order),
    shipment: shipmentOut(order.shipmentId ? extra.shipments.get(order.shipmentId) : undefined),
    claim: claimOut(extra.claim),
    return: returnOut(
      extra.returned,
      extra.returned?.shipmentId ? extra.shipments.get(extra.returned.shipmentId) : undefined,
    ),
    createdAt: order.createdAt.toISOString(),
  };
}

/** Views with names, shipments, sites, files and invoices from other modules. */
/** Each order's deposit and balance as placed (partial-payments.md D2), by order. */
export type DepositShares = ReadonlyMap<
  string,
  { percentBps: number; depositPaise: bigint; balancePaise: bigint }
>;

export function marketplaceViews(
  deps: {
    ports: CommercePorts;
    invoices: OrderInvoices;
    claimOf: (orderId: string) => Promise<Claim | undefined>;
    returnOf: (orderId: string) => Promise<Return | undefined>;
    shipment: (id: string) => Promise<ShipmentFacts | undefined>;
    checkout: (id: string) => Promise<Checkout>;
    location: (id: string) => Promise<LocationFacts | undefined>;
    /** A sample order's lines' fees (samples.md S6). */
    sampleRefunds: (orderId: string) => Promise<SampleRefund[]>;
    /** The installations bought with these seller orders (installation.md §4). */
    installations?: ((orderIds: readonly string[]) => Promise<InstallationJob[]>) | undefined;
    /** The orders placed with a deposit, by order (partial-payments.md D2); unset, none. */
    balances?: ((orderIds: readonly string[]) => Promise<DepositShares>) | undefined;
    /** The time a pickup code's expiry is read against. */
    now: () => Date;
    /** The `commerce.samples.max_per_order` setting now (D22). */
    maxSamples: () => number;
    /** The `commerce.refunds.expected_working_days` setting now (M9). */
    refundDays: () => number;
    /** Whether the order would travel with an e-way bill now (its threshold is a setting). */
    ewayRequired: (order: MaterialsOrder) => boolean;
  } & ReleaseReads,
) {
  const { ports } = deps;
  const names = (orgIds: readonly string[]) => ports.names([...new Set(orgIds)]);
  const files = async (ids: readonly string[]) =>
    ids.length > 0
      ? ports.fileUrls(ids)
      : new Map<string, { status: string; url: string | null }>();
  const fileOut = (map: Map<string, { status: string; url: string | null }>, id: string) => ({
    id,
    status: map.get(id)?.status ?? 'missing',
    url: map.get(id)?.url ?? null,
  });

  /** The order's own facts from its claim, return and shipments. */
  async function facts(order: MaterialsOrder) {
    const [claim, returned] = await Promise.all([deps.claimOf(order.id), deps.returnOf(order.id)]);
    const ids = [order.shipmentId, returned?.shipmentId].filter((x): x is string => Boolean(x));
    const shipments = new Map<string, ShipmentFacts>();
    for (const id of ids) {
      const found = await deps.shipment(id);
      if (found) shipments.set(id, found);
    }
    return { claim, returned, shipments };
  }

  async function customerOrderOut(order: MaterialsOrder, sellerName: string, full: boolean) {
    const [extra, place] = await Promise.all([
      facts(order),
      order.deliveryMode === 'pickup' && order.locationId
        ? deps.location(order.locationId)
        : Promise.resolve(undefined),
    ]);
    const base = {
      ...baseOut(order, sellerName, extra, deps.ewayRequired(order)),
      pickupAt: place
        ? {
            name: place.name,
            line1: place.line1,
            line2: place.line2,
            city: place.city,
            pincode: place.pincode,
          }
        : null,
      refunds: refundsOf(order, extra.returned, extra.claim, deps.refundDays()),
      boqSources: order.lines.flatMap((l) =>
        (l.sources ?? []).map((s) => ({
          lineNo: l.lineNo,
          boqId: s.boqId,
          rowNo: s.rowNo,
          quantity: s.quantity,
        })),
      ),
      sampleRefunds: order.sample
        ? (await deps.sampleRefunds(order.id)).map((r) => sampleRefundOut(r, deps.refundDays()))
        : [],
    };
    if (!full) return { ...base, sellerCard: null, proofPhotos: [], invoices: [] };
    const [invoices, [sellerCard]] = await Promise.all([
      order.invoiceId ? deps.invoices.forHold(order.holdId) : Promise.resolve<OrderInvoice[]>([]),
      sellerCards(ports, [order.sellerOrgId]),
    ]);
    const links = await files([
      ...order.proofPhotoIds,
      ...invoices.flatMap((i) => (i.documentMediaId ? [i.documentMediaId] : [])),
    ]);
    return {
      ...base,
      sellerCard: sellerCard ?? null,
      proofPhotos: order.proofPhotoIds.map((id) => fileOut(links, id)),
      // The seller's invoice and its credit and debit notes (FG-05), and once released the
      // platform's freight invoice.
      invoices: invoices
        .filter((i) => ['supply', 'credit_note', 'debit_note', 'platform_fee'].includes(i.kind))
        .map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          totalPaise: i.totalPaise,
          issuedAt: i.issuedAt,
          document: i.documentMediaId ? fileOut(links, i.documentMediaId) : null,
        })),
    };
  }

  /** What the customer sent with the order's return or claim, its photos as signed links. */
  async function evidenceOf(extra: Awaited<ReturnType<typeof facts>>) {
    const source = extra.returned
      ? { kind: 'return' as const, row: extra.returned }
      : extra.claim
        ? { kind: 'claim' as const, row: extra.claim }
        : null;
    if (!source) return null;
    const links = await files(source.row.photoIds);
    return {
      kind: source.kind,
      description: source.row.description,
      photos: source.row.photoIds.map((id) => fileOut(links, id)),
    };
  }

  async function sellerOut(order: MaterialsOrder, full = false) {
    const [nameMap, extra, location, money, invoices] = await Promise.all([
      names([order.sellerOrgId]),
      facts(order),
      order.locationId ? deps.location(order.locationId) : Promise.resolve(undefined),
      full ? sellerMoney(order, deps) : Promise.resolve(NO_MONEY),
      full && order.invoiceId
        ? deps.invoices.forHold(order.holdId)
        : Promise.resolve<OrderInvoice[]>([]),
    ]);
    let site: z.infer<typeof SellerMarketplaceOrderDto>['site'] = null;
    if (order.deliveryMode === 'seller' && full) {
      const checkout = await deps.checkout(order.checkoutId!);
      // purchasing.md P6: a business's site is the business's address, not the member's own.
      const address = await siteAddressOf(ports, order, checkout);
      site = address
        ? {
            line1: address.line1,
            line2: [address.line2, address.landmark].filter(Boolean).join(', ') || null,
            city: address.city,
            pincode: address.pincode,
            contactName: checkout.delivery.contactName,
            contactPhone: checkout.delivery.contactPhone,
            floor: checkout.delivery.floor,
          }
        : null;
    }
    return {
      ...baseOut(
        order,
        nameMap.get(order.sellerOrgId) ?? 'The seller',
        extra,
        deps.ewayRequired(order),
      ),
      pickupCode: pickupOut(
        order.shipmentId ? extra.shipments.get(order.shipmentId) : undefined,
        deps.now(),
      ),
      location: location ? { id: location.id, code: location.code, name: location.name } : null,
      site,
      siteNote: order.siteNote,
      receivedBy: order.receivedBy,
      proofPhotoIds: order.proofPhotoIds,
      ...money,
      // The seller's own papers; the freight invoice is the platform's to the customer.
      invoices: invoices
        .filter((i) => ['supply', 'credit_note', 'debit_note'].includes(i.kind))
        .map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          totalPaise: i.totalPaise,
          issuedAt: i.issuedAt,
        })),
      evidence: full ? await evidenceOf(extra) : null,
    };
  }

  return {
    async checkoutOut(
      checkout: Checkout,
      orders: readonly MaterialsOrder[],
      full = false,
      /** The deposit just allocated, where its rows are not yet committed. */
      placed?: DepositShares,
    ) {
      const nameMap = await names(orders.map((o) => o.sellerOrgId));
      const shares =
        placed ?? (await deps.balances?.(orders.map((o) => o.id))) ?? (new Map() as DepositShares);
      const onDeposit = orders.flatMap((o) => {
        const share = shares.get(o.id);
        return share ? [{ orderId: o.id, ...share }] : [];
      });
      const owed = onDeposit.reduce((sum, s) => sum + s.balancePaise, 0n);
      const payPaise = checkout.totalPaise - checkout.discountPaise + checkout.installationPaise;
      return {
        id: checkout.id,
        status: checkout.status,
        city: checkout.city,
        pincode: checkout.pincode,
        projectId: checkout.projectId,
        clientLabel: checkout.clientLabel,
        projectLabel: checkout.projectLabel,
        pickupLocationIds: checkout.pickupLocationIds,
        buyer:
          checkout.buyerOrgId && checkout.buyer
            ? { orgId: checkout.buyerOrgId, ...checkout.buyer }
            : null,
        delivery: checkout.delivery,
        totals: {
          taxablePaise: String(checkout.taxablePaise),
          gstPaise: String(checkout.gstPaise),
          ...(checkout.levyPaise > 0n ? { levyPaise: String(checkout.levyPaise) } : {}),
          goodsPaise: String(checkout.goodsPaise),
          freightPaise: String(checkout.freightPaise),
          freightGstPaise: String(checkout.freightGstPaise),
          totalPaise: String(checkout.totalPaise),
          discountPaise: String(checkout.discountPaise),
          installationPaise: String(checkout.installationPaise),
          payPaise: String(payPaise),
        },
        promotions: checkout.promotions.map(appliedOut),
        emiPlan: checkout.emiPlan,
        payWith: checkout.payWith,
        deposit:
          onDeposit.length > 0
            ? {
                percentBps: onDeposit[0]!.percentBps,
                payNowPaise: String(payPaise - owed),
                balancePaise: String(owed),
                orders: onDeposit.map((s) => ({
                  orderId: s.orderId,
                  depositPaise: String(s.depositPaise),
                  balancePaise: String(s.balancePaise),
                })),
              }
            : null,
        installations: (
          await (deps.installations?.(orders.map((o) => o.id)) ?? Promise.resolve([]))
        ).map((j) => ({
          jobId: j.id,
          orderId: j.orderId,
          variantId: j.variantId,
          packageName: j.packageName,
          quantity: j.quantity,
          unit: j.unit,
          amountPaise: String(j.amountPaise),
          status: j.status,
          startsAt: iso(j.startsAt),
        })),
        expiresAt: checkout.expiresAt.toISOString(),
        paidAt: iso(checkout.paidAt),
        orders: await Promise.all(
          orders.map((o) => customerOrderOut(o, nameMap.get(o.sellerOrgId) ?? 'The seller', full)),
        ),
        createdAt: checkout.createdAt.toISOString(),
      };
    },

    sellerOut,

    async opsOut(order: MaterialsOrder, full = false) {
      const [view, claim, returned] = await Promise.all([
        sellerOut(order, full),
        deps.claimOf(order.id),
        deps.returnOf(order.id),
      ]);
      return {
        ...view,
        customerId: order.customerId,
        addressId: order.addressId,
        intentId: order.intentId,
        holdId: order.holdId,
        invoiceId: order.invoiceId,
        creditNoteId: order.creditNoteId,
        shipmentId: order.shipmentId,
        claimPhotoIds: claim?.photoIds ?? [],
        claimRejectRequest:
          claim?.rejectRequestedBy && claim.rejectRequestedAt
            ? {
                requestedBy: claim.rejectRequestedBy,
                requestedAt: claim.rejectRequestedAt.toISOString(),
                note: claim.rejectRequestNote ?? '',
              }
            : null,
        claimDecidedBy: claim?.decidedBy ?? null,
        returnPhotoIds: returned?.photoIds ?? [],
        sampleRefunds: order.sample
          ? (await deps.sampleRefunds(order.id)).map((r) => sampleRefundOut(r, deps.refundDays()))
          : [],
      };
    },

    /** Whom the cart is bought for, and the businesses the customer may choose (T1). */
    cartBuyerOut(current: CartBuyer, options: readonly TradeBuyer[]) {
      return { orgId: current.orgId, notice: current.notice, options: options.map(buyerOut) };
    },

    /**
     * M1: the cart as priced now, with its consignments' freight and promise, and what its
     * promotions take off (promotions.md §4).
     */
    async cartOut(
      cart: PricedCart,
      buyerNotice: BuyerNotice | null = null,
      offer: CartOffer | null = null,
      installations: ReadonlyMap<string, InstallationOffer> = new Map(),
    ) {
      const installation = (variantId: string, sample: boolean) => {
        const i = sample ? undefined : installations.get(variantId);
        // Not advertised where it cannot be had, unless the customer ticked it (N1).
        if (!i || (i.unavailable !== null && !i.selected)) return null;
        return {
          selected: i.selected,
          packageName: i.packageName,
          quantity: i.quantity,
          unit: i.unit,
          amountPaise: i.amountPaise === null ? null : String(i.amountPaise),
          workPaise: i.workPaise === null ? null : String(i.workPaise),
          feePaise: i.feePaise === null ? null : String(i.feePaise),
          unavailable: i.unavailable,
        };
      };
      const bought = [...installations.values()].filter(
        (i) => i.selected && i.unavailable === null,
      );
      const sumOf = (pick: (i: InstallationOffer) => bigint | null) =>
        bought.reduce((sum, i) => sum + (pick(i) ?? 0n), 0n);
      const installPaise = sumOf((i) => i.amountPaise);
      const lineOf = new Map(
        (cart.priced?.orders ?? []).flatMap((o) =>
          o.priced.lines.map((l) => [`${o.key}|${l.variantId}`, l] as const),
        ),
      );
      const orgIds = cart.lines.flatMap((l) => (l.offer ? [l.offer.sellerOrgId] : []));
      const [nameMap, cards] = await Promise.all([names(orgIds), sellerCards(ports, orgIds)]);
      const quoteOf = (key: string): ConsignmentQuote | undefined => cart.quotes.get(key);
      const discount = offer?.evaluation.discountPaise ?? 0n;
      return {
        lines: cart.lines.map((l) => {
          const key = l.offer
            ? lineKey({
                sellerOrgId: l.offer.sellerOrgId,
                locationId: l.location?.id ?? null,
                sample: l.sample,
              })
            : '';
          const priced = lineOf.get(`${key}|${l.variantId}`);
          const sample = l.sample === true;
          const unitPaise = sample ? l.sampleOffer?.pricePaise : l.offer?.pricePaise;
          // R3-16: one unit with GST and the levies the line bears in its unit, as it is priced.
          const unitWithGst =
            unitPaise === undefined
              ? null
              : withGst(unitPaise, l.gstRateBps, 1, l.levies, sample ? SAMPLE_UNIT : l.offer?.unit);
          return {
            sample,
            variantId: l.variantId,
            sku: l.variant?.sku ?? null,
            title: l.variant?.title ?? null,
            productSlug: l.variant?.productSlug ?? null,
            offerId: l.offerId,
            sellerOrgId: l.offer?.sellerOrgId ?? null,
            sellerName: l.offer ? (nameMap.get(l.offer.sellerOrgId) ?? null) : null,
            locationId: l.location?.id ?? null,
            quantity: sample ? 1 : l.quantity,
            unit: sample ? SAMPLE_UNIT : (l.offer?.unit ?? null),
            unitPricePaise: unitPaise === undefined ? null : String(unitPaise),
            unitWithGstPaise: unitWithGst ? String(unitWithGst.totalPaise) : null,
            mrpPaise: !sample && l.offer?.mrpPaise ? String(l.offer.mrpPaise) : null,
            gstRateBps: l.gstRateBps,
            minQuantity: sample ? 1 : (l.offer?.minQuantity ?? null),
            maxQuantity: sample ? 1 : (l.offer?.maxQuantity ?? null),
            tierDiscountBps: l.tierDiscountBps,
            priceBasis: priceBasisOut(l.priceBasis, l.levelSpend),
            nextLevel: nextLevelOut(l.nextLevel),
            // The trade tier's part only; the seller's own discount is its own field (S4).
            discountPaise: priced
              ? String(discountOf(priced) - BigInt(priced.sellerDiscountPaise ?? '0'))
              : null,
            taxablePaise: priced?.taxablePaise ?? null,
            gstPaise: priced?.gstPaise ?? null,
            totalPaise: priced?.totalPaise ?? null,
            promotionPaise: String(
              offer?.evaluation.lineDiscounts.get(`${key}|${l.variantId}`) ?? 0n,
            ),
            ...(priced?.sellerDiscountPaise
              ? { sellerDiscountPaise: priced.sellerDiscountPaise }
              : {}),
            ...(priced?.levies
              ? { levies: priced.levies, levyPaise: priced.levyPaise ?? '0' }
              : {}),
            promisedDate: quoteOf(key)?.promisedDate ?? null,
            problems: l.problems,
            installation: installation(l.variantId, sample),
          };
        }),
        consignments: [...cart.quotes.values()].map((q) => {
          // P14: each supplier and origin is its own commitment, with its own totals.
          const from = cart.lines.find((l) => l.location && l.location.id === q.locationId);
          const own = cart.site ? cart.priced?.orders.find((o) => o.key === q.key) : undefined;
          return {
            sellerOrgId: q.sellerOrgId,
            locationId: q.locationId,
            sample: isSampleKey(q.key),
            deliveryMode: q.deliveryMode,
            pickupOffered: q.pickupOffered ?? (q.locationId !== null && !isSampleKey(q.key)),
            serviceable: q.serviceable,
            freightPaise: String(q.freight?.freightPaise ?? 0n),
            freightGstPaise: String(q.freight?.gstPaise ?? 0n),
            promisedDate: q.promisedDate,
            vehicleClass: q.vehicleClass,
            origin: from?.location
              ? { city: from.location.city, pincode: from.location.pincode }
              : null,
            ...(q.explained ? { freight: freightOut(freezeFreight(q.explained)) } : {}),
            ...(q.transport ? { transport: consignmentTransportOut(q.transport) } : {}),
            totals: own
              ? {
                  taxablePaise: String(own.priced.taxablePaise),
                  gstPaise: String(own.priced.gstPaise),
                  goodsPaise: String(own.priced.amountPaise),
                  freightPaise: String(own.freightPaise),
                  freightGstPaise: String(own.freightGstPaise),
                  totalPaise: String(own.holdPaise),
                }
              : null,
          };
        }),
        totals:
          cart.priced && cart.site
            ? {
                taxablePaise: String(cart.priced.totals.taxablePaise),
                gstPaise: String(cart.priced.totals.gstPaise),
                goodsPaise: String(cart.priced.totals.goodsPaise),
                freightPaise: String(cart.priced.totals.freightPaise),
                freightGstPaise: String(cart.priced.totals.freightGstPaise),
                totalPaise: String(cart.priced.totals.totalPaise),
                ...(cart.priced.totals.levyPaise === undefined
                  ? {}
                  : { levyPaise: String(cart.priced.totals.levyPaise) }),
              }
            : null,
        sellers: cards,
        buyer: cart.buyer && buyerOut(cart.buyer),
        buyerNotice,
        promotions: (offer?.evaluation.applied ?? []).map((a) =>
          appliedOut({ ...a, amountPaise: String(a.amountPaise) }),
        ),
        sellerPromotions: (cart.priced ? (cart.sellers?.applied ?? []) : []).map((a) => ({
          ...appliedOut({ ...a, amountPaise: String(a.amountPaise) }),
          sellerOrgId: a.sellerOrgId,
        })),
        coupon: offer?.coupon
          ? { code: offer.coupon, refusal: offer.evaluation.couponRefusal }
          : null,
        discountPaise: String(discount),
        installationPaise: String(installPaise),
        installationWorkPaise: String(sumOf((i) => i.workPaise)),
        installationFeePaise: String(sumOf((i) => i.feePaise)),
        payPaise:
          cart.priced && cart.site
            ? String(cart.priced.totals.totalPaise - discount + installPaise)
            : null,
        samples: {
          count: cart.lines.filter((l) => l.sample).length,
          max: deps.maxSamples(),
        },
        sharedTrip: cart.sharedTrip ? sharedTripOfferOut(cart.sharedTrip, nameMap) : null,
      };
    },
  };
}

/** What the cart's promotions give now, with the coupon typed (cart promotions' `forCart`). */
export interface CartOffer {
  evaluation: Evaluation;
  coupon: string | null;
  /** The sellers' own discounts, already in the priced cart (seller-promotions.md S4). */
  sellers?: SellerEvaluation | null;
}

const appliedOut = (a: {
  promotionId: string;
  name: string;
  code: string | null;
  amountPaise: string;
}) => ({ promotionId: a.promotionId, name: a.name, code: a.code, amountPaise: a.amountPaise });

const buyerOut = (b: TradeBuyer) => ({
  orgId: b.orgId,
  kind: b.kind,
  legalName: b.legalName,
  gstin: b.gstin,
  tier: b.tier,
});

/** What came off a priced line: its list value less its taxable value (T4, and S4). */
const discountOf = (l: { unitPricePaise: string; quantity: number; taxablePaise: string }) =>
  BigInt(l.unitPricePaise) * BigInt(l.quantity) - BigInt(l.taxablePaise);

export type MarketplaceViews = ReturnType<typeof marketplaceViews>;
