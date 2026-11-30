// @platform/contracts: the only way apps and services learn each other's shapes.
// Per-service HTTP clients are generated into src/clients/<service>/ and imported as
// `@platform/contracts/clients/<service>`.
export { createServiceClient, type ServiceClientOptions } from './clients/create-client';
export {
  ConversationEnquiryCompletedV1,
  ConversationMessageReceivedV1,
  ConversationRepliedV1,
  DeliveryFailedV1,
  ThreadMessagePostedV1,
} from './events/comms';
export {
  CityChangedV1,
  CONFIG_ITEM_ACTIONS,
  ConfigItemActivatedV1,
  ConfigRulesDueV1,
  ConfigSettingActivatedV1,
  ConfigSettingWithdrawnV1,
} from './events/config';
export {
  CUSTOM_FIELD_PERSONAL_DATA,
  CustomFieldValue,
  CustomFieldValueSetV1,
} from './events/customise';
export { APPROVAL_STEP_CAUSES, ApprovalStepOpenedV1 } from './events/approvals';
export { LeadCreatedV1, LeadSlaBreachedV1 } from './events/crm';
export { ENQUIRY_STATES, EnquiryMovedV1 } from './events/enquiries';
export {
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
} from './events/aftersales';
export { BadgeExpiredV1, BadgeIssuedV1, ReferralRewardedV1 } from './events/growth';
export {
  ShipmentBookedV1,
  ShipmentCancelledV1,
  ShipmentDeliveredV1,
  ShipmentFailedV1,
  ShipmentOutForDeliveryV1,
  ShipmentPickedUpV1,
  ShipmentReturnedV1,
} from './events/logistics';
export {
  CheckoutLapsedV1,
  CheckoutPaidV1,
  CheckoutPaidV2,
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
} from './events/commerce';
export { PartyStatusChangedV1 } from './events/network';
export { PosBillRecordedV1 } from './events/pos';
export { FinancingApplicationDecidedV1 } from './events/financing';
export {
  TicketOpenedV1,
  TicketRepliedV1,
  TicketResolvedV1,
  TicketSlaBreachedV1,
} from './events/support';
export {
  ChangeDecidedV1,
  ChangeProposedV1,
  ContractGeneratedV1,
  ContractSignedV1,
  ContractTerminatedV1,
  DigestReadyV1,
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
  QuoteNotSelectedV1,
  QuoteReturnedV1,
  QuoteSentV1,
  QuoteSentV2,
  PermitReminderV1,
  ReviewReminderV1,
  RevisionDecidedV1,
  RevisionRequestedV1,
  StageSlaBreachedV1,
  VendorInvitedV1,
} from './events/projects';
export {
  QuickJobAcceptedV1,
  QuickJobAssignedV1,
  QuickJobBookedV1,
  QuickJobCancelledV1,
  QuickJobSchedulableV1,
  QuickJobCompletedV1,
  QuickJobDeclinedV1,
  QuickJobIssueRaisedV1,
  QuickJobReleasedV1,
  QuickJobUnassignedV1,
} from './events/quick-jobs';
export { defineEvent, EventCause, type EventDefinition, type EventOf } from './events/define-event';
export {
  ConsentRecordedV1,
  MembershipChangedV1,
  OrgCreatedV1,
  SessionCreatedV1,
  SessionRevokedV1,
  UserCreatedV1,
} from './events/identity';
export {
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
} from './events/payments';
export { CatalogueCategoryChangedV1, CatalogueProductChangedV1 } from './events/catalogue';
export { appLink, type AppDomains, type LinkTarget } from './links';
export {
  OTHER_ROOM_LABEL,
  ROOM_LABELS,
  ROOM_TAGS,
  roomOf,
  SPEC_KEYS,
  SPEC_LABELS,
  type RoomTag,
  type SpecKey,
} from './rooms';
export {
  MediaBundleRequestedV1,
  MediaDocumentRequestedV1,
  MediaObjectUploadedV1,
  MediaSegmentationRequestedV1,
} from './events/media';
export {
  BookingCancelledV1,
  BookingConfirmedV1,
  BookingReminderV1,
  BookingRescheduledV1,
} from './events/scheduling';
export { TemplateUnpublishedV1, TemplateVersionPublishedV1 } from './events/templates';
export { MESSAGE_CATEGORIES, MessageContent, type MessageCategory } from './message-content';
export { parseEvent, type KnownEvent, type ParseEventResult } from './events/registry';
// Handoff notifications (docs/design/handoff-notifications.md, FG-10).
export { RENTAL_BOOKING_STATES, RentalBookingMovedV1 } from './events/rentals';
export {
  DESIGN_ENGAGEMENT_STATES,
  DesignEngagementMovedV1,
  DesignVersionMovedV1,
} from './events/design';
export { WageRunCreatedV1 } from './events/labour';
export {
  InvoiceMatchHoldChangedV1,
  PurchaseApprovalDecidedV1,
  PurchaseApprovalRequestedV1,
  SellerOrderHandoverDisputedV1,
  SellerOrderPickupBookedV1,
} from './events/commerce';
export { SNAG_STATES, SnagMovedV1 } from './events/projects';
export { PAYMENT_RETURN_REASONS, PaymentReturnedV1 } from './events/payments';
