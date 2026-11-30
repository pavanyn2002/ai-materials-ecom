import type { z } from 'zod';
import type { EventDefinition } from './define-event';
import {
  ConversationEnquiryCompletedV1,
  ConversationMessageReceivedV1,
  ConversationRepliedV1,
  DeliveryFailedV1,
  ThreadMessagePostedV1,
} from './comms';
import {
  CityChangedV1,
  ConfigItemActivatedV1,
  ConfigRulesDueV1,
  ConfigSettingActivatedV1,
  ConfigSettingWithdrawnV1,
} from './config';
import { CustomFieldValueSetV1 } from './customise';
import { ApprovalStepOpenedV1 } from './approvals';
import { EnquiryMovedV1 } from './enquiries';
import { LeadCreatedV1, LeadSlaBreachedV1 } from './crm';
import { BadgeExpiredV1, BadgeIssuedV1, ReferralRewardedV1 } from './growth';
import {
  ShipmentBookedV1,
  ShipmentCancelledV1,
  ShipmentDeliveredV1,
  ShipmentFailedV1,
  ShipmentOutForDeliveryV1,
  ShipmentPickedUpV1,
  ShipmentReturnedV1,
} from './logistics';
import {
  CheckoutLapsedV1,
  CheckoutPaidV1,
  CheckoutPaidV2,
  SellerOrderAcceptedV1,
  SellerOrderCancelledV1,
  SellerOrderClaimRaisedV1,
  SellerOrderClaimResolvedV1,
  SellerOrderDeliveredV1,
  SellerOrderDispatchedV1,
  SellerOrderPaidV1,
  SellerOrderRefundStartedV1,
  SellerOrderReleasedV1,
  SellerOrderReturnRequestedV1,
  SampleConvertedV1,
  SampleDeliveredV1,
  SampleRefundStartedV1,
  RfqBidSubmittedV1,
  SellerOrderReadyForPickupV1,
  ReorderDueV1,
  BoqScheduleAlertedV1,
  Gstr2bAtRiskV1,
  SupplierCreditReminderV1,
  SellerOrderTroubleRaisedV1,
  SellerOrderExtraProposedV1,
  MaterialsOrderCancelledV1,
  MaterialsOrderClaimRaisedV1,
  MaterialsOrderClaimResolvedV1,
  MaterialsOrderConfirmedV1,
  MaterialsOrderDeliveredV1,
  MaterialsOrderDispatchedV1,
  MaterialsOrderPaidV1,
  MaterialsOrderPaidV2,
  MaterialsOrderReleasedV1,
  OfferChangedV1,
  OfferLowStockV1,
  PurchaseApprovalRequestedV1,
  PurchaseApprovalDecidedV1,
  InvoiceMatchHoldChangedV1,
  SellerOrderPickupBookedV1,
  SellerOrderHandoverDisputedV1,
} from './commerce';
import { PartyStatusChangedV1 } from './network';
import { FinancingApplicationDecidedV1 } from './financing';
import { PosBillRecordedV1 } from './pos';
import { TicketOpenedV1, TicketRepliedV1, TicketResolvedV1, TicketSlaBreachedV1 } from './support';
import {
  AmcActivatedV1,
  AmcCancelledV1,
  AmcEndedV1,
  AmcRenewalDueV1,
  AmcVisitDueV1,
  RequestDoneV1,
  RequestOpenedV1,
  RequestSlaBreachedV1,
  WarrantyExpiringV1,
  WarrantyRegisteredV1,
} from './aftersales';
import {
  ChangeDecidedV1,
  ChangeProposedV1,
  ContractGeneratedV1,
  DigestReadyV1,
  ContractSignedV1,
  ContractTerminatedV1,
  InspectionCompletedV1,
  InspectionReportApprovedV1,
  InvitationAcceptedV1,
  InvitationDeclinedV1,
  QuoteQuestionPostedV1,
  MilestoneCompletedV1,
  MilestoneCompletedV2,
  MilestoneFundedV1,
  MilestoneIssueRaisedV1,
  MilestoneIssueResolvedV1,
  MilestoneReleasedV1,
  PlatformRatingSubmittedV1,
  ProjectCancelledV1,
  ProjectCompletedV1,
  ProjectWorkspaceActivatedV1,
  ProjectOwnerAssignedV1,
  ScheduleSlippedV1,
  SafetyIncidentReportedV1,
  ProjectRequestedV1,
  ProjectRequestedV2,
  RevisionDecidedV1,
  RevisionRequestedV1,
  QuoteNotSelectedV1,
  QuoteReturnedV1,
  QuoteSentV1,
  QuoteSentV2,
  PermitReminderV1,
  ReviewReminderV1,
  StageSlaBreachedV1,
  VendorInvitedV1,
  SnagMovedV1,
} from './projects';
import {
  QuickJobAcceptedV1,
  QuickJobAssignedV1,
  QuickJobBookedV1,
  QuickJobCancelledV1,
  QuickJobCompletedV1,
  QuickJobDeclinedV1,
  QuickJobIssueRaisedV1,
  QuickJobReleasedV1,
  QuickJobSchedulableV1,
  QuickJobUnassignedV1,
} from './quick-jobs';
import {
  ConsentRecordedV1,
  MembershipChangedV1,
  OrgCreatedV1,
  SessionCreatedV1,
  SessionRevokedV1,
  UserCreatedV1,
} from './identity';
import {
  HoldHeldV1,
  HoldPlatformRefundedV1,
  HoldRefundedV1,
  HoldToppedUpV1,
  HoldReleasedV1,
  IntentExpiredV1,
  LedgerEntryPostedV1,
  PaymentCapturedV1,
  PayoutFailedV1,
  PayoutSettledV1,
  ReconciliationBreakFoundV1,
  RefundFailedV1,
  SubmerchantActivatedV1,
  SubscriptionAuthorisedV1,
  SubscriptionCancelledV1,
  SubscriptionChargedV1,
  SubscriptionHaltedV1,
  PaymentReturnedV1,
} from './payments';
import { CatalogueCategoryChangedV1, CatalogueProductChangedV1 } from './catalogue';
import {
  MediaBundleRequestedV1,
  MediaDocumentRequestedV1,
  MediaObjectUploadedV1,
  MediaSegmentationRequestedV1,
} from './media';
import {
  BookingCancelledV1,
  BookingConfirmedV1,
  BookingReminderV1,
  BookingRescheduledV1,
} from './scheduling';
import { TemplateUnpublishedV1, TemplateVersionPublishedV1 } from './templates';
import { RentalBookingMovedV1 } from './rentals';
import { DesignEngagementMovedV1, DesignVersionMovedV1 } from './design';
import { WageRunCreatedV1 } from './labour';

// Every published event must be listed here so consumers can validate any message they receive.
const DEFINITIONS = [
  UserCreatedV1,
  SessionCreatedV1,
  SessionRevokedV1,
  OrgCreatedV1,
  MembershipChangedV1,
  ConsentRecordedV1,
  TemplateVersionPublishedV1,
  TemplateUnpublishedV1,
  MediaObjectUploadedV1,
  MediaDocumentRequestedV1,
  MediaBundleRequestedV1,
  MediaSegmentationRequestedV1,
  CatalogueProductChangedV1,
  CatalogueCategoryChangedV1,
  BookingConfirmedV1,
  BookingRescheduledV1,
  BookingCancelledV1,
  BookingReminderV1,
  LedgerEntryPostedV1,
  PaymentCapturedV1,
  HoldHeldV1,
  HoldRefundedV1,
  HoldToppedUpV1,
  HoldPlatformRefundedV1,
  RefundFailedV1,
  IntentExpiredV1,
  HoldReleasedV1,
  PayoutSettledV1,
  PayoutFailedV1,
  SubmerchantActivatedV1,
  ReconciliationBreakFoundV1,
  SubscriptionAuthorisedV1,
  SubscriptionChargedV1,
  SubscriptionHaltedV1,
  SubscriptionCancelledV1,
  DeliveryFailedV1,
  ConversationMessageReceivedV1,
  ConversationRepliedV1,
  ConversationEnquiryCompletedV1,
  ThreadMessagePostedV1,
  LeadCreatedV1,
  LeadSlaBreachedV1,
  ReferralRewardedV1,
  BadgeIssuedV1,
  BadgeExpiredV1,
  ProjectRequestedV1,
  VendorInvitedV1,
  QuoteReturnedV1,
  QuoteSentV1,
  ContractGeneratedV1,
  ContractSignedV1,
  ContractTerminatedV1,
  InspectionCompletedV1,
  InspectionReportApprovedV1,
  QuoteQuestionPostedV1,
  MilestoneCompletedV1,
  MilestoneCompletedV2,
  MilestoneReleasedV1,
  PlatformRatingSubmittedV1,
  ChangeProposedV1,
  DigestReadyV1,
  // Lifecycle messages (TP-09): completion, cancellation, issues and the review reminder.
  ProjectCompletedV1,
  ProjectWorkspaceActivatedV1,
  ProjectCancelledV1,
  MilestoneIssueRaisedV1,
  MilestoneIssueResolvedV1,
  ReviewReminderV1,
  // A building permit's reminder (permits.md PM6, TX-02).
  PermitReminderV1,
  // Money-step messages (TP-10): the milestone funded.
  MilestoneFundedV1,
  // Request and quote messages (TP-19): who made a request, a revised quote, a quote not chosen.
  ProjectRequestedV2,
  QuoteSentV2,
  QuoteNotSelectedV1,
  // Stage templates (docs/design/adaptability.md §5.1).
  StageSlaBreachedV1,
  // A project's internal owner (projects.md §11, TP-13).
  ProjectOwnerAssignedV1,
  // A contracted project's forecast slipped (delay-terms.md D7, FN TP-01).
  ScheduleSlippedV1,
  // A serious site incident or near miss (site-safety.md S7, FG-25).
  SafetyIncidentReportedV1,
  // A vendor's answer to its invitation (projects.md §13, TP-15).
  InvitationAcceptedV1,
  InvitationDeclinedV1,
  // Customer-requested revisions and change decisions (projects.md §14; TP-08).
  RevisionRequestedV1,
  RevisionDecidedV1,
  ChangeDecidedV1,
  // Enquiries (docs/design/adaptability.md §5.2).
  EnquiryMovedV1,
  QuickJobBookedV1,
  QuickJobAssignedV1,
  QuickJobAcceptedV1,
  QuickJobDeclinedV1,
  QuickJobCompletedV1,
  QuickJobIssueRaisedV1,
  QuickJobReleasedV1,
  QuickJobCancelledV1,
  QuickJobUnassignedV1,
  QuickJobSchedulableV1,
  PartyStatusChangedV1,
  MaterialsOrderPaidV1,
  MaterialsOrderPaidV2,
  MaterialsOrderConfirmedV1,
  MaterialsOrderDispatchedV1,
  MaterialsOrderDeliveredV1,
  MaterialsOrderClaimRaisedV1,
  MaterialsOrderClaimResolvedV1,
  MaterialsOrderReleasedV1,
  MaterialsOrderCancelledV1,
  OfferChangedV1,
  OfferLowStockV1,
  // Marketplace checkouts and seller orders (docs/design/marketplace-orders.md §5).
  CheckoutPaidV1,
  CheckoutPaidV2,
  CheckoutLapsedV1,
  SellerOrderPaidV1,
  SellerOrderAcceptedV1,
  SellerOrderDispatchedV1,
  SellerOrderDeliveredV1,
  SellerOrderCancelledV1,
  SellerOrderRefundStartedV1,
  SellerOrderReturnRequestedV1,
  SellerOrderClaimRaisedV1,
  SellerOrderClaimResolvedV1,
  SellerOrderReleasedV1,
  // Samples (docs/design/samples.md §5).
  SampleDeliveredV1,
  SampleConvertedV1,
  SampleRefundStartedV1,
  // RFQs (docs/design/rfqs.md §5).
  RfqBidSubmittedV1,
  // Trade buying extras (docs/design/trade-extras.md §6).
  SellerOrderReadyForPickupV1,
  ReorderDueV1,
  BoqScheduleAlertedV1,
  Gstr2bAtRiskV1,
  SupplierCreditReminderV1,
  SellerOrderTroubleRaisedV1,
  SellerOrderExtraProposedV1,
  TicketOpenedV1,
  TicketRepliedV1,
  TicketResolvedV1,
  TicketSlaBreachedV1,
  ShipmentBookedV1,
  ShipmentPickedUpV1,
  ShipmentOutForDeliveryV1,
  ShipmentDeliveredV1,
  ShipmentFailedV1,
  ShipmentReturnedV1,
  ShipmentCancelledV1,
  // Settings (docs/design/configuration.md §6).
  ConfigSettingActivatedV1,
  ConfigSettingWithdrawnV1,
  ConfigRulesDueV1,
  // Definition items (docs/design/adaptability.md §3).
  ConfigItemActivatedV1,
  // Custom fields' values, for fields exposed in events (docs/design/adaptability.md §6.1).
  CustomFieldValueSetV1,
  // Approval policies' steps (docs/design/adaptability.md §6.2).
  ApprovalStepOpenedV1,
  CityChangedV1,
  // Aftersales (docs/design/warranties.md §6).
  WarrantyRegisteredV1,
  WarrantyExpiringV1,
  // AMC plans (docs/design/amc-plans.md §6).
  AmcVisitDueV1,
  AmcRenewalDueV1,
  AmcCancelledV1,
  AmcEndedV1,
  AmcActivatedV1,
  // Seller POS (docs/design/seller-pos.md §5, R2-69).
  PosBillRecordedV1,
  // Financing (docs/design/financing.md §3, R2-18).
  FinancingApplicationDecidedV1,
  // Service requests and claims (docs/design/warranties.md §6, R2-41).
  RequestOpenedV1,
  RequestDoneV1,
  RequestSlaBreachedV1,
  // Every handoff told to whoever it waits for (docs/design/handoff-notifications.md, FG-10).
  RentalBookingMovedV1,
  DesignEngagementMovedV1,
  DesignVersionMovedV1,
  WageRunCreatedV1,
  PurchaseApprovalRequestedV1,
  PurchaseApprovalDecidedV1,
  InvoiceMatchHoldChangedV1,
  SellerOrderPickupBookedV1,
  SellerOrderHandoverDisputedV1,
  SnagMovedV1,
  PaymentReturnedV1,
] as const;

export type KnownEvent = z.infer<(typeof DEFINITIONS)[number]['schema']>;

const BY_TYPE: ReadonlyMap<string, EventDefinition<string, z.ZodObject>> = new Map(
  DEFINITIONS.map((definition) => [definition.type, definition]),
);

export type ParseEventResult =
  | { ok: true; event: KnownEvent }
  | { ok: false; error: 'UNKNOWN_EVENT_TYPE'; type: unknown }
  | { ok: false; error: 'INVALID_EVENT'; type: string; issues: z.core.$ZodIssue[] };

/** Validates a raw message against its registered schema. Never throws. */
export function parseEvent(raw: unknown): ParseEventResult {
  const type =
    typeof raw === 'object' && raw !== null ? (raw as { type?: unknown }).type : undefined;
  const definition = typeof type === 'string' ? BY_TYPE.get(type) : undefined;
  if (!definition) return { ok: false, error: 'UNKNOWN_EVENT_TYPE', type };

  const result = definition.schema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      error: 'INVALID_EVENT',
      type: definition.type,
      issues: result.error.issues,
    };
  }
  return { ok: true, event: result.data as KnownEvent };
}
