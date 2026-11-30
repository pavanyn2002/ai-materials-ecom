// What Ops says after an action. URLs carry codes, never text, so a crafted link cannot make our
// pages say something we did not write. Pure: unit-tested.

export const NOTICES = {
  // User administration (identity.md §5, FS-03).
  user_suspended: 'Suspended: they are signed out everywhere and cannot sign in until reactivated.',
  user_reactivated: 'Reactivated: they can sign in again with a code.',
  user_signed_out: 'Signed out on every device. They can sign in again with a code.',
  staff_disabled: 'Disabled: they are signed out and cannot sign in to Ops.',
  // AMC plans (amc-plans.md §4).
  amc_plan_created: 'Plan added as a draft. Give it a price in a city, then put it on sale.',
  amc_price_set: 'Price saved. Plans bought before keep the price they were bought at.',
  amc_plan_published: 'The plan is on sale where it has a price.',
  amc_plan_archived: 'The plan is archived: no new purchases. Plans bought keep running.',
  amc_subscription_cancelled:
    'The plan is cancelled. Every visit not yet done is being refunded to the customer’s source.',
  // The aftersales queue (warranties.md §3, §4).
  request_assigned: 'The request is yours now.',
  request_visit_booked:
    'Revisit booked on the vendor’s calendar. The customer and the vendor are both told.',
  request_overridden:
    'Decline overridden. The warranty return is open; the seller ships the replacement.',
  request_closed: 'Request closed. The customer sees the resolution.',
  order_confirmed: 'Order confirmed for the seller.',
  order_declined: 'Order declined for the seller. The customer is being refunded.',
  order_invoiced: 'The seller’s tax invoice is issued.',
  order_dispatched: 'Order dispatched.',
  order_delivered:
    'Delivery recorded. The seller is paid when the return window ends, unless a claim is raised.',
  order_cancelled: 'Order cancelled. The customer is being refunded.',
  claim_rejected: 'Claim rejected. The release to the seller goes ahead.',
  claim_refund: 'Claim accepted. Finance refunds the accepted lines from the held money.',
  claim_reject_requested:
    'Rejection asked for. Another Ops member approves or declines it; the money stays held until then.',
  claim_reject_declined: 'Rejection declined. The claim is open again for a decision.',
  claim_reject_withdrawn: 'Your rejection request is withdrawn. The claim is open again.',
  price_saved: 'Price saved.',
  // Shipments, holidays and parcel sizes (logistics.md §4; ops-logistics-finance.md, FS-04).
  shipment_quoted:
    'Shipment quoted: its freight and promised day are fixed. Book it when the goods are ready.',
  shipment_booked: 'Pickup booked with the carrier. The seller and Commerce are told.',
  shipment_cancelled: 'Shipment cancelled. A new one is quoted afresh.',
  shipment_polled: 'The carrier was asked; its news, if any, is on the tracking below.',
  holiday_saved: 'Holiday saved. New promises skip it; promises already made keep their dates.',
  holiday_removed: 'Holiday removed. It is a working day for new promises.',
  parcel_default_saved:
    'Parcel saved. Variants beneath the category without their own size ship at it.',
  // E-invoices, levy rates (adaptability.md §4.2, §4.4; FS-04).
  einvoice_retried: 'Sent to the IRP again. It shows as waiting until the IRP answers.',
  einvoice_cancelled: 'IRN cancelled at the IRP. Issue a fresh invoice if one is still owed.',
  levy_rate_added: 'Levy rate added. It takes effect from its day; earlier rates stay on record.',
  // Snags, warranties, parties, categories and ranges (ops-projects-catalogue.md, FS-05).
  warranty_voided: 'Warranty voided. The customer is no longer covered by it.',
  party_submitted: 'Submitted for review. Another person approves or returns it.',
  category_activated: 'Category active again. Products can be put in it.',
  category_archived: 'Category archived. It leaves the shop’s navigation.',
  // Packages (packages.md §3, §5; ops-projects-catalogue.md, FS-05).
  package_created: 'Draft added. Publish it when its lines and range are right.',
  package_saved: 'Draft saved. Quotes already made keep what they priced.',
  package_active: 'Published: the package is on sale where every line has a platform rate.',
  package_draft: 'Taken off sale. It can be edited now; publishing it again raises its version.',
  package_archived: 'Archived: nobody can buy or be quoted it. Quotes already made stay.',
  package_quoted: 'Quote made and frozen. Share it with the lead.',
  // Sellers' locations (docs/design/offers.md §3).
  location_saved: 'Location added. Its city is where its offers deliver.',
  location_closed: 'Location closed. Its offers leave the buy box until it reopens.',
  location_reopened: 'Location reopened. Its offers are back in the buy box.',
  material_added: 'Added to the materials list.',
  material_changed: 'Line changed.',
  material_removed: 'Line removed from the list.',
  review_published: 'Review published.',
  review_rejected: 'Review rejected. The customer sees the reason and may edit and resubmit.',
  review_taken_down: 'Review taken down. The customer sees the reason and may edit and resubmit.',
  reply_published: 'Reply published. It shows under its review while replies are on.',
  reply_rejected: 'Reply rejected. The business sees the reason and may write it again.',
  party_approve: 'Approved: the party is verified.',
  party_return: 'Returned to draft. The party can change its details and submit again.',
  party_reject: 'Application rejected.',
  party_suspend: 'Suspended: the party gets no new work.',
  party_reinstate: 'Reinstated: the party is verified again.',
  check_cleared: 'Finding cleared. The check no longer blocks the party.',
  check_upheld: 'Finding upheld. The check keeps blocking the party.',
  // TC-06: a licence's review (service-licences.md SL6).
  licence_verified: 'Licence verified. It counts for the services that require it.',
  licence_rejected: 'Licence rejected. The business sees your note and can send it again.',
  warning_issued: 'Warning recorded.',
  // A vendor's scorecard (vendor-scorecards.md V4, V5).
  scorecard_excluded:
    'Left out of that indicator. The vendor sees what was left out and why, not your note.',
  scorecard_revoked: 'It counts again.',
  scorecard_recomputed: 'Snapshot recomputed: its figures changed, so it is the next revision.',
  scorecard_unchanged: 'Recomputed: the figures are the same, so the snapshot stays as it was.',
  // Trade accounts (trade-accounts.md T2).
  tier_changed:
    'Tier changed. The business’s cart prices at it from now; placed orders keep theirs.',
  // Sellers' categories (docs/design/seller-hub.md §3).
  // Brand claims (supply-chain.md §4).
  brand_approve: 'Verified: the brand may now authorise its distributors and dealers.',
  brand_reject: 'Rejected: the seller sees your note and may claim again.',
  brand_revoke: 'Revoked: its authorisations, restricted lines and badges lapse at once.',
  // Sellers' brand letters (buyer-extras.md DL9, FG-13).
  letter_verify:
    'Verified: the seller’s listings of the brand show it as authorised while the letter is in force.',
  letter_reject: 'Rejected: the seller sees your note and may upload another letter.',
  letter_revoke: 'Revoked: the seller’s listings no longer show the brand as authorised.',
  // Buyers' missing-product requests (buyer-extras.md DL11, FG-13).
  request_added: 'Answered: the buyer sees the product you added.',
  request_declined: 'Declined: the buyer sees your note.',
  // A duplicate merged (buyer-extras.md DL12, FG-13); the counts show beside it.
  product_merged:
    'Merged into this product. The duplicate is archived and its page redirects here.',
  category_approve: 'Approved: the seller may list in this category and those below it.',
  category_reject: 'Request rejected. The seller sees your note and may ask again.',
  category_revoke: 'Approval revoked: no new listings in this category. Existing offers stay.',
  job_assigned: 'Job confirmed to the vendor. They are asked to accept it.',
  job_cancelled: 'Job cancelled. The customer is being refunded.',
  job_released: 'Issue resolved: the vendor is paid.',
  job_refunded: 'Issue resolved: the customer is being refunded.',
  milestone_released: 'Issue resolved: the milestone is released to the vendor.',
  milestone_refunded: 'Issue resolved: the milestone is being refunded to the customer.',
  // Two people for decisions that move money (milestones.md §3a, R1-52).
  release_requested:
    'Release asked for. Another Ops member approves it before the money moves; it stays held until then.',
  // A split (dispute-settlement.md, R2-06): part back to the customer, the rest to the vendor.
  split_requested:
    'Split asked for. Another Ops member approves it; then the refund to the customer goes first and the rest is released to the vendor.',
  split_approved:
    'Approved: the refund to the customer goes first, then the rest is released to the vendor.',
  project_cancelled: 'Approved: the project is cancelled and the customer is being refunded.',
  decision_declined: 'Declined. Nothing changed; the one who asked sees why.',
  decision_withdrawn: 'Your request is withdrawn. Nothing changed.',
  rule_added:
    'New version added. It applies from its effective date; earlier versions stay as they were.',
  tax_rate_added: 'New GST rate added from its effective date.',
  tier_added: 'New trade-tier discount added from its effective date.',
  volume_rule_added:
    'New volume rule added. From its date, businesses whose spend meets it move up to the tier each day.',
  card_created: 'Rate card created. Add its rates below.',
  // Market rates (market-rates.md §4).
  market_rates_refreshed: 'Market rates refreshed from the contracts signed so far.',
  rate_added: 'Rate added from its effective date; quotes already sent keep their rates.',
  card_archived: 'Rate card archived. Its rates no longer apply to new quotes.',
  card_activated: 'Rate card active again.',
  template_published: 'Published. New uses of this template take the published version.',
  template_unpublished: 'Unpublished. The template is not used until a version is published again.',
  recon_run: 'Reconciliation run. Any breaks it found are in the list below.',
  settlement_imported: 'Settlement report imported. Run reconciliation for that day to match it.',
  escrow_share_retry_requested:
    'Retry asked for. Another Finance person approves it before our share is sent again.',
  escrow_share_retried: 'Retry approved. Our share has been sent to the escrow bank again.',
  escrow_share_retry_rejected: 'Retry declined. The share stays failed.',
  escrow_statement_imported:
    'Escrow bank statement imported and reconciled. Any breaks it found are listed with it and in Reconciliation breaks.',
  break_explained: 'Break cleared with your explanation.',
  break_written_off: 'Break written off against the approved write-off entry.',
  refund_approved: 'Refund approved and sent to the payment aggregator.',
  refund_rejected: 'Refund rejected. The money stays held.',
  entry_approved: 'Entry approved and posted to the ledger.',
  entry_rejected: 'Entry rejected. Nothing was posted.',
  entry_proposed: 'Entry proposed. Another Finance person approves it before it posts.',
  refund_requested: 'Refund sent to the payment aggregator.',
  refund_awaiting: 'Refund requested. Another Finance person approves it before it is sent.',
  hold_disputed: 'Hold marked disputed. It cannot be released until the dispute is cleared.',
  dispute_cleared: 'Dispute cleared. The hold can be released again.',
  payout_retried: 'Payout sent again to the payment aggregator.',
  payout_retry_requested:
    'Retry asked for. Another Finance person approves it before the payout is sent again.',
  payout_retry_rejected: 'Retry declined. The payout stays failed until someone asks again.',
  // Set-offs and stuck price increases (money-edges.md M2, M5; FG-12).
  set_off_write_off_requested:
    'Write-off asked for. Another Finance person approves it; until then it is still taken from payouts.',
  set_off_written_off: 'Written off. Nothing more is taken from the payee’s payouts for it.',
  set_off_write_off_rejected:
    'Write-off declined (or withdrawn). It is still taken from the payee’s next payouts.',
  debit_note_issued: 'Debit note issued now. The order’s release goes ahead.',
  debit_note_voided:
    'Price increase voided. Its money is going back to the buyer from the order’s hold.',
  ticket_logged: 'Ticket logged. Its deadlines run from now.',
  ticket_replied: 'Reply sent to the customer.',
  ticket_noted: 'Internal note added. The customer does not see it.',
  ticket_assigned: 'Ticket assigned.',
  ticket_escalated: 'Ticket escalated one level.',
  ticket_linked: 'Links saved.',
  ticket_waiting: 'Marked waiting on the customer. It opens again when they write.',
  ticket_open: 'Ticket open again.',
  ticket_resolved: 'Resolved. The customer has the resolution and is asked to rate the help.',
  ticket_closed: 'Ticket closed.',
  ticket_disputed:
    'Dispute raised: the release is frozen. Ops decide release or refund on the project or the dispatch board.',
  report_saved: 'Saved on this phone; it will be sent when there is signal.',
  // QC checks and snags (qc-snags-handover.md §6, §7).
  qc_saved: 'Check saved on this phone; it will be sent when there is signal.',
  snag_raised: 'Snag raised. It holds its milestone’s release until it is resolved.',
  snag_closed: 'Snag verified and closed.',
  // Delay terms (delay-terms.md D3).
  holdup_upheld: 'Hold-up upheld: its days move the agreed date on.',
  holdup_rejected: 'Hold-up rejected: its days do not count.',
  snag_reopened: 'Sent back to the vendor as not fixed.',
  snag_withdrawn: 'Snag withdrawn.',
  // Inspection reports (inspection-reports.md §3): approval is what the customer receives.
  inspection_report_approved:
    'Report approved. The customer is told and can open it now; its PDF follows in a minute or two.',
  inspection_report_pdf_requested:
    'The PDF is being made again; refresh in a minute. The customer can download it once it is ready.',
  // A project's files (projects.md §16, TP-18): opened only once ready, and only a listed one.
  project_file_pending: 'That file is still being prepared; open it again in a minute.',
  project_file_missing: 'That file is not available: it is gone, or not one of this project’s.',
  // Marketplace operations (marketplace-operations.md §1, §3).
  product_active: 'Published: the product is live on the storefront.',
  product_draft: 'Back to draft: off the storefront until published again.',
  product_archived:
    'Archived: off the storefront and out of its collections. The reason is audited.',
  offer_blocked:
    'Offer taken down: out of the buy box and not buyable until you restore it. The seller sees why.',
  offer_unblocked: 'Offer restored: back in the buy box while the seller keeps it active.',
  collection_created: 'Collection created as a draft. Add its products, then publish it.',
  collection_saved: 'Collection saved.',
  collection_published:
    'Published: it shows on the storefront and on the category pages it is placed on.',
  collection_draft: 'Back to draft: off the storefront until published again.',
  collection_archived: 'Collection archived.',
  // The style quiz (style-quiz.md §4).
  style_image_added: 'Photo added to the quiz. Check its tags and words below.',
  style_image_saved: 'Photo saved. Answers already given count it as it is now.',
  style_term_saved: 'Saved. Tag pickers and the quiz use it as it is now.',
  // The room visualiser (room-visualiser.md §3, §4).
  scene_added: 'Scene added as a draft. Mark its floor and walls, then put it on the site.',
  scene_saved: 'Scene saved. The site shows it as it is now within a minute.',
  scene_active: 'The scene is on the site: shoppers can lay products in it.',
  scene_retired: 'Scene retired. Shoppers no longer see it.',
  texture_saved: 'Texture saved. Shoppers see it in the visualiser within a minute.',
  texture_removed: 'Texture removed from the visualiser.',
  // Listing checks and sellers' words (listing-extraction.md §4).
  listing_flag_dismissed:
    'Dismissed. The flag stays dismissed while the price or photo is the same.',
  jargon_added: 'Added. The next suggestion uses it.',
  jargon_saved: 'Saved. The next suggestion uses it.',
  jargon_deleted: 'Deleted. Suggestions no longer translate that word.',
  // A category's interchangeable attributes (alternatives.md §3).
  category_spec_keys_saved:
    'Saved. Its products are regrouped: those with equal values for these attributes stand in for each other.',
  // A category's installation (installation.md §2).
  category_installation_saved:
    'Saved. The cart offers this installation with the category’s products where it is priced.',
  proposal_accepted: 'Accepted: a draft product is made. Complete it, then publish it.',
  proposal_rejected: 'Proposal rejected. The seller sees your note.',
  // Presales review of vendors' quotes (operations-gaps.md §3).
  quote_approved:
    'Approved: the customer sees this version now. The vendor’s earlier released version is replaced.',
  quote_returned:
    'Returned to the vendor with your note. Their next version comes back to this queue.',
  order_accepted:
    'Accepted for the seller. A platform delivery’s pickup is booked with the carrier.',
  return_withdrawn: 'Return withdrawn: the customer keeps the goods and the release goes ahead.',
  // The driver's pickup code (pickup-otp.md).
  pickup_confirmed:
    'Pickup confirmed with the driver’s code. The order moves to dispatched shortly.',
  pickup_code_sent: 'The carrier is sending the driver a new pickup code.',
  return_received: 'Recorded as back with the seller: the refund or replacement goes ahead.',
  order_noted: 'Note added. Only Ops see it.',
  // Payment recoveries (marketplace-orders.md §11).
  recovery_closed: 'Recovery closed with your note.',
  // A supplier's performance correction (supplier-statements.md S10, TD-18).
  correction_decided: 'Decided. The supplier sees it, and its figures follow.',
  // A renter's dispute of an owner's damage claim (equipment-rental.md I9, TX-06).
  rental_dispute_decided:
    'Decided. The rest of the deposit is refunded to the renter; what the owner keeps waits for Finance.',
  // A seller order's money against Payments (payment-visibility.md, TD-12).
  payments_checked: 'Checked against Payments now; what it found is below.',
  recovery_decided: 'Recorded. The seller sees it on the order.',
  // Invoice matching (invoice-matching.md, TD-15).
  matching_checked: 'Matched again now; what it found is below.',
  finding_overridden:
    'Overridden for these figures. The business sees why; the supplier sees that it was.',
  // AI assists (docs/design/ai-gateway.md §4).
  ai_updated: 'Saved. The assist follows it from its next use.',
  // The lead inbox (docs/design/crm.md §3, §11).
  lead_logged:
    'Lead logged. If the number already had an open lead, this contact joined it (one lead per number).',
  lead_moved: 'Stage changed. The move is on the timeline.',
  lead_closed: 'Lead closed with your reason. Reopen it if they come back.',
  lead_reopened: 'Lead reopened as new.',
  lead_assigned: 'Assignment saved.',
  // A project's internal owner (projects.md §11, TP-13).
  owner_assigned: 'Owner saved. The history keeps who it was before and why it changed.',
  owner_ended: 'Ownership ended. The project has no owner until someone is named.',
  // A lead's handoff to a project (projects.md §12, TP-14).
  project_started:
    'Project started from the lead, with its presales agent as the owner. The customer sees it in their account.',
  project_started_no_agent:
    'Project started from the lead. The lead had no agent, so name the project’s owner on its page.',
  project_started_not_eligible:
    'Project started from the lead. Its agent cannot own projects, so name the project’s owner on its page.',
  project_started_unavailable:
    'Project started from the lead. Staff details did not load, so name the project’s owner on its page.',
  project_started_agent_changed:
    'Project started from the lead. The lead changed agent meanwhile, so name the project’s owner on its page.',
  // Customer revision requests held for triage (projects.md §14; TP-08).
  revision_forwarded:
    'Request passed on. The contractor sees it now and answers with a new version or a change.',
  revision_declined: 'Request declined. The customer reads your note.',
  lead_call_logged:
    'Call logged. It counts as the first response, and it clears the lead’s follow-up.',
  lead_noted: 'Note added to the timeline.',
  lead_qualified: 'Qualification saved.',
  follow_up_set: 'Follow-up set. The lead shows under Follow-up due when its time comes.',
  follow_up_cleared: 'Follow-up cleared.',
  lead_booked: 'Booked through Scheduling. The lead moved on if it was earlier in the pipeline.',
  agent_saved: 'Agent saved. New leads go to active agents covering their city.',
  agent_paused: 'Agent paused: no new leads go to them. Their open leads stay assigned.',
  agent_resumed: 'Agent active again: new leads can go to them.',
  snippet_created: 'Saved. Agents find it under scripts and quick replies.',
  snippet_saved: 'Saved.',
  snippet_paused: 'Taken out of use. It stays here to edit or use again.',
  snippet_resumed: 'In use again.',
  // Promotions (docs/design/promotions.md §3, §6).
  // Sponsored campaigns (sponsored-placement.md §3).
  ad_campaign_approve: 'Campaign approved. Its ads can show within a minute.',
  ad_campaign_reject: 'Campaign sent back to the seller with your note.',
  ad_campaign_suspend: 'Campaign suspended. Its ads stop within a minute; no click is charged.',
  ad_campaign_reinstate: 'Campaign reinstated. The seller resumes it when ready.',
  ad_campaign_end: 'Campaign ended.',
  ad_day_voided: 'That day’s clicks are voided: not charged, and off the month’s invoice.',
  ad_statements_issued: 'The ad invoices due are issued; payouts take them from the next run.',
  ad_statements_pending:
    'Invoices are written; some wait for Payments and are issued on the next try. Nothing is issued twice.',
  // A seller's promotion ended by Ops (seller-promotions.md S8).
  seller_promotion_ended: 'The seller’s promotion is ended. Carts stop getting it at once.',
  // Platform templates on the Pro plan only (pro-subscription.md §1).
  template_advanced_on: 'Marked advanced: only businesses on Pro can use it.',
  template_advanced_off: 'No longer advanced: every business can use it.',
  promotion_created:
    'Draft saved. Check its terms, then activate it: customers get it only while it is active.',
  promotion_saved: 'Promotion saved.',
  promotion_activated:
    'Active: customers get it from its start to its end, within its budget. Its terms are now frozen.',
  promotion_paused: 'Paused: new carts and checkouts do not get it until you resume it.',
  promotion_resumed: 'Active again: customers get it until its end.',
  promotion_ended:
    'Ended: it is no longer given and cannot start again. A coupon’s code is free for another coupon.',
  // Referrals and the programme (docs/design/growth.md §3, §4, G6).
  referral_voided: 'Referral voided: it gives no reward, and your reason is on its record.',
  referral_approved: 'Approved: the rewards are issued and both parties are told.',
  programme_saved:
    'Programme saved as a new version. New referrals and points follow it; those already made keep theirs.',
  // Trades, services and work items (docs/design/services-and-pages.md §1, §4).
  trade_created:
    'Trade added. Only GST-registered vendors can pick it until an admin classifies it.',
  trade_saved: 'Trade saved.',
  trade_archived:
    'Trade archived: vendors and services that have it keep it; nobody new can pick it.',
  trade_active: 'Trade restored: vendors and new services can pick it again.',
  trade_classified: 'Classification saved with its reading. The change is in the audit log.',
  service_created: 'Service created. Add its work items, then write its public page below.',
  service_saved: 'Service saved.',
  warranty_saved: 'Warranty saved. Later deliveries carry it; earlier warranties keep theirs.',
  service_active: 'Service active: on the site’s list and in new leads and quotes.',
  service_archived: 'Service deactivated: off the site’s list; projects that have it keep it.',
  work_item_created: 'Work item added.',
  work_item_saved: 'Work item saved.',
  work_item_active: 'Work item active: back in new quotes and rate cards.',
  work_item_archived: 'Work item deactivated: out of new quotes; quotes that have it keep it.',
  // Service groups and service pages (services-and-pages.md §2, §4).
  group_created: 'Group added. Publish service pages under it to show it on the site.',
  group_saved: 'Group saved. The site shows the change within five minutes.',
  group_archived:
    'Group archived: it leaves the site within five minutes; its pages show under More services.',
  group_active: 'Group restored: it shows on the site again within five minutes.',
  page_saved: 'Draft saved. Publish it when it is ready.',
  page_saved_live:
    'Saved. The page stays published; the site shows the change within five minutes.',
  page_published:
    'Published. The page shows on the site within five minutes, while the service is active.',
  page_unpublished: 'Unpublished: the page leaves the site within five minutes and stays a draft.',
  // Payment plans (milestone-plans.md §3): a project's own plan, until its contract.
  plan_saved:
    'Payment plan saved for this project. Vendors quoting see it; the contract takes it as it is then.',
  plan_default: 'The project is back on its service’s default payment plan.',
  // RFQs for bulk quantities (rfqs.md §3): Ops may cancel an open one.
  rfq_cancelled: 'RFQ cancelled. Its bids end with it, and the buyer sees it closed.',
  // The Settings console (configuration.md §3, §4).
  setting_saved:
    'Saved. The new value is in force now; the apps pick it up within a minute. The old one is in its history.',
  // platform-mode.md §5: a partner's business opened and its owner invited.
  partner_invited:
    'Business opened. Its owner gets the invitation on that phone or email and accepts it after signing in.',
  setting_drafted:
    'Saved as a draft. Another admin activates it under Approvals; until then the value in force stays.',
  setting_activated: 'Activated. It applies from its start, or from now if it has none.',
  setting_rejected: 'Draft rejected. The value in force stays.',
  setting_withdrawn: 'Withdrawn. It will not apply.',
  // Rule packs (configuration.md §10 S5).
  pack_imported:
    'Pack imported as a draft. Nothing changes until each row is decided, the pack reviewed and a second person activates it.',
  pack_decided: 'Decision saved.',
  pack_reviewed:
    'Pack reviewed. Someone from Finance who did not import or review it activates it.',
  pack_reopened: 'Pack reopened: change the decisions, then review it again.',
  pack_rejected: 'Pack rejected. None of its rows reach the register.',
  pack_activated:
    'Pack activated. Its accepted rows are on the register from their dates; the excluded rows are not.',
  // Configuration packages (adaptability.md §10.1, FG-11).
  cpk_imported:
    'Package imported. Nothing changes until its items are accepted and the import is activated.',
  cpk_accepted: 'Accepted as a draft. It applies only when the import is activated.',
  cpk_excluded: 'Excluded. Its draft is withdrawn.',
  cpk_activated:
    'Activated. The accepted items are in force; environment-specific ones stay drafts.',
  cpk_discarded: 'Import discarded. Its drafts are withdrawn and nothing changed.',
  // {Brand} Certified's practical checks (certification.md B5).
  check_recorded: 'Result recorded. Someone else confirms it before it counts.',
  check_passed: 'Confirmed: the check passed and the business has its badge.',
  check_failed: 'Confirmed: the check did not pass. The business may name another job.',
  check_returned: 'Sent back to be checked and recorded again.',
  // Data requests (data-rights.md §3).
  data_request_retried: 'Sent back to the job; it runs again within a minute.',
  data_request_rejected: 'Request closed. The customer sees your reason on their privacy page.',
  // Personal-data breaches (dpdp-loose-ends.md §8, FG-07).
  breach_recorded: 'Breach recorded. Its clocks run from when you became aware of it.',
  breach_facts_updated: 'Facts saved. They are on the trail.',
  breach_step_recorded: 'Step recorded.',
  breach_notice_recorded: 'Notice recorded with its text.',
  breach_report_extended: 'The Board’s extension is recorded; the report’s clock runs to it.',
  breach_closed: 'Breach closed.',
  // Cities (cities.md §3, §4.4).
  city_created: 'City added, coming soon. Register the GSTIN in its state, then launch it.',
  city_saved: 'City saved.',
  city_launched: 'City launched. It takes new work from now, invoiced from its state’s GSTIN.',
  city_paused: 'City paused. Work already booked runs on; nothing new is taken there.',
  // The Pro plan (pro-subscription.md §4).
  pro_plan_saved: 'Pro plan saved. A new price applies to subscriptions started from now.',
  // Automations and Ops' tasks (adaptability.md §6.3, R3-29).
  call_replayed: 'Sent again. The call is tried within a minute, with its own id.',
  task_done: 'Task done. It leaves the queue.',
  task_cancelled: 'Task cancelled. It leaves the queue.',
  // The Customise console (adaptability.md §3).
  item_saved: 'Saved. The new revision is in force now; the one before is in its history.',
  item_drafted:
    'Saved as a draft. Another admin activates it under Approvals; until then the revision in force stays.',
  item_activated: 'Activated. It is in force from its start, or from now if it has none.',
  item_rejected: 'Draft rejected. The revision in force stays.',
  item_withdrawn: 'Withdrawn. It will not apply.',
  item_retired: 'Retired. Nothing of it is in force now; the shipped default applies.',
  // Previews (adaptability.md §10.2, A6; R3-37).
  preview_made:
    'Preview made and kept. For the next 24 hours the drafts it names may be activated; after that, preview them again.',
  // Versions and rollback (adaptability.md §10.3; R3-38).
  rollback_drafted:
    'Rollback drafted. Nothing in force has changed yet: the drafts wait under Approvals for their preview and second person.',
  // R3-11 ADAPT-1: retiring what took two people waits for a second person.
  item_retire_requested:
    'Retiring it waits for another admin under Approvals; until then the revision stays in force.',
  // A project's or quick job's stage (adaptability.md §5.1, R3-21).
  stage_document_accepted: 'Document accepted. It counts towards its stage.',
  stage_document_rejected:
    'Document rejected. The uploader sees your note and is asked for another file.',
  stage_repinned: 'Moved to the newest stage template. Its stages apply from now.',
  // Languages (adaptability.md §9, R3-35).
  language_pack_imported:
    'Pack imported and in force. Its coverage is below; a key it lacks shows English.',
  language_pack_drafted:
    'Pack imported as a draft (it carries message templates, or changes reviewed text). A second person activates it below or under Approvals.',
  language_pack_reviewed:
    'Marked reviewed, as a draft. A second person activates it; then the language can go live.',
  language_templates_drafted:
    'The pack’s message templates are drafts in Templates now (ones that existed are kept). Publish each there.',
  // Enquiries and offerings (adaptability.md §5.2, R3-23).
  enquiry_visit_booked: 'Visit booked. The customer and the partner are both told.',
  enquiry_visited: 'Visit marked done. A booking may be asked for now.',
  enquiry_contacted: 'Marked contacted. A visit still booked was let go.',
  enquiry_lost: 'Marked lost, with the reason.',
  enquiry_closed: 'Enquiry closed. Any money held is released to the partner now.',
  enquiry_booking_asked: 'Booking asked for. The customer is sent the payment.',
  enquiry_booked: 'Booked: the booking is recorded, no money moves.',
  enquiry_cancelled: 'Enquiry cancelled. Held money is refunded in full, as Ops cancelled.',
  offering_archived: 'Offering taken down. Enquiries already made go on.',
  // Approvals (adaptability.md §6.2, R3-27).
  approval_approved:
    'Approved. The next stage opens, or the request is carried out once its last stage approves.',
  approval_rejected: 'Rejected. The one who asked sees your note; the record stays as it was.',
  approval_withdrawn: 'Withdrawn. Nobody decides it now; the record stays as it was.',
  delegation_created:
    'Delegation saved. Your delegate decides your approval steps for you, shown as “X for Y”.',
  delegation_ended: 'Delegation ended. Your delegate no longer decides for you.',
  // A project's handoffs (G1, TP-12): its vendors, its bookings and cancelling it.
  vendors_matched:
    'Matching done. The vendors it proposes are on the list; nobody is invited until you confirm.',
  vendors_matched_none:
    'Matching found nobody new to propose. Those already on the list keep their places.',
  shortlist_confirmed:
    'Shortlist confirmed. Vendors new to it are invited and told; those taken off no longer see the project, and their quotes still out are withdrawn.',
  project_booked: 'Booked. The customer is told the time, with the video link for a consultation.',
  booking_moved: 'Moved. The customer is told the new time; the old booking stays in the history.',
  booking_cancelled: 'Booking cancelled. The customer is told, with your reason.',
  booking_completed: 'Marked done.',
  booking_no_show: 'Marked as a no-show.',
  project_cancelled_now:
    'Project cancelled. The customer sees your reason; anything held for unpaid work is being refunded.',
  project_cancel_asked:
    'Cancel asked for. Another Ops member approves or declines it; the project stays as it is until then.',
  // A project's commission override (milestones.md §4b, TF-11).
  commission_override_asked:
    'Commission change asked for. Another Ops member approves or declines it; releases keep the rate until then.',
  commission_override_applied:
    'Commission change applied: every release of this project not yet made takes it, and the payouts already scheduled were priced again.',
  commission_override_applied_deferred:
    'Commission change applied, but some scheduled payouts could not be priced again (held by an issue or a snag, or Payments did not answer). Price them again once they clear.',
  commission_override_declined: 'Commission change declined. The one who asked sees your note.',
  commission_override_withdrawn: 'Your commission change was withdrawn.',
  commission_repriced: 'The scheduled payouts were priced again at the rate that applies.',
  commission_repriced_deferred:
    'Some scheduled payouts still could not be priced again; try again once their hold is free.',
  // A project's paid inspection (inspection-fees.md IF6, TF-13).
  inspection_fee_waived:
    'Inspection fee waived. Nothing is charged; if it was paid, all of it is on its way back to the customer.',
  // Ops' order operations (ops-order-operations.md, FS-01): the exception workspace, returns,
  // shortfalls and shared trips.
  exception_taken: 'The exception is yours now. Answer it before its deadline.',
  exception_assigned: 'The exception has its new owner; they answer it now.',
  exception_responded: 'Your answer is recorded with its next step.',
  exception_resolved: 'Exception resolved. It leaves the open queue.',
  return_authorised: 'Return authorised. Its pickup, credit or refund goes ahead.',
  return_rejected: 'Return rejected. The order is delivered again and its dispute cleared.',
  refund_retried: 'The refund is asked for again. It shows as refunded once Payments confirms.',
  shortfall_credited:
    'Shortfall credited. The buyer is refunded for what never arrived, and the credit note follows.',
  trip_sequenced:
    'The trip’s order and windows are saved. Tell the carrier about stops already booked.',
  // Calendars (scheduling.md §4, FS-06).
  calendar_created: 'Calendar added. Set its working week so it can take bookings.',
  calendar_saved: 'Calendar saved.',
  hours_saved: 'Working week saved. Bookings already made stand.',
  time_off_added: 'Time off added. No one can book that time on this calendar.',
  time_off_removed: 'Time off removed. That time is bookable again.',
  booked_for_someone: 'Booked. They hear of it as for any booking.',
  // Independent assessments in disputes (dispute-assessment.md §6, TP-05).
  assessment_ordered:
    'Assessment ordered. No decision on this milestone can be asked until its report is filed or it is cancelled.',
  assessment_reported: 'Report filed. Decide the issue with it in hand.',
  assessment_cancelled: 'Assessment cancelled. The issue can be decided without it.',
  // The defect-liability holdback (defect-holdback.md §8, FN TP-08).
  holdback_deduction_asked:
    'Deduction asked for. A second staff member approves or declines it; nothing moves until then.',
  holdback_deduction_approved:
    'Deduction approved. It is refunded to the customer first, then the rest is released to the vendor.',
  holdback_deduction_declined: 'Deduction declined (or withdrawn). The holdback stays held.',
  // Takedown orders (intermediary-takedowns.md §8, FG-02).
  takedown_recorded: 'Order recorded. Its deadline runs from when it was received.',
  takedown_target_removed: 'Done: the content is removed, or was not there. It is on the trail.',
  takedown_targets_added: 'Content added under the same order and deadline.',
  takedown_replied: 'Reply recorded. The order is closed.',
} as const;

export type NoticeCode = keyof typeof NOTICES;

/** Errors by code: the API refusals staff can meet here, and the forms' own. */
export const ERRORS: Record<string, string> = {
  // User administration (identity.md §5, FS-03).
  users_forbidden: 'Your role can see people but not suspend them or sign them out.',
  staff_forbidden: 'Only admins who manage staff can disable someone.',
  staff_self: 'Another admin disables you; you cannot disable yourself.',
  LAST_ADMIN:
    'There must always be at least one active admin. Give someone else the admin role first.',
  LAST_UNSCOPED_ADMIN:
    'Two admins must always work in every city. Widen another admin to every city first.',
  // Equipment hire (equipment-rental.md I9, TX-06).
  rental_note: 'Say why, in 3 to 1,000 characters: the owner and the renter read it.',
  rental_split:
    'For a split, type the rupees the owner keeps: more than nothing, less than the deposit.',
  RENTAL_AMOUNT_INVALID: 'The amount kept must be between nothing and the deposit held.',
  // The Pro plan (pro-subscription.md §4).
  pro_plan_forbidden: 'Your role can see the Pro plan but not change it. Ask an admin.',
  pro_plan_stale:
    'Someone saved the plan since this page loaded; it has been reloaded. Save again.',
  pro_plan_price: 'Enter the price a month in rupees, up to ₹1,00,000; 0 takes Pro off sale.',
  pro_plan_days: 'The trial is 1 to 90 days and the grace 0 to 14.',
  pro_plan_seats: 'Seats are 1 to 25 on each plan.',
  // Cities (cities.md §3, §4.1).
  CITY_EXISTS: 'A city with this short name exists.',
  CITY_NOT_REGISTERED:
    'Register the platform’s GSTIN in this city’s state first: Settings › Brand › Legal entity, with the scope state:<code>.',
  cities_forbidden: 'Only admins add, change, launch or pause cities.',
  // I9: the registry is changed only by staff who work in every city.
  SCOPE_WIDER:
    'You work in some cities only: staff who work in every city change what applies to every city (cities, settings and definitions).',
  city_form:
    'Give a short name (lowercase words with hyphens), a name, a state and PIN prefixes of 3 to 6 digits.',
  // {Brand} Certified's practical checks (certification.md B5).
  certification_note: 'Say what you saw on the job in 10 to 1,000 characters.',
  certification_forbidden: 'Practical checks need the growth:certification:check permission.',
  certification_second_person:
    'You recorded this result, so someone else confirms it or sends it back.',
  certification_stale: 'Someone moved this check meanwhile. The page shows it now.',
  // Data requests (data-rights.md §3, §4.1).
  data_request_reason: 'Give the customer a reason of 5 to 500 characters.',
  ERASURE_STARTED: 'Part of this erasure has run, so it cannot be closed: retry it instead.',
  // Personal-data breaches (dpdp-loose-ends.md §4, FG-07).
  breach_title: 'Give a one-line title (2 to 200 characters).',
  breach_summary: 'Say what happened (10 to 4,000 characters).',
  breach_aware: 'Give the date and time you became aware of it, in India time.',
  breach_times: 'Give the times in India time, or leave them empty.',
  breach_categories: 'Tick at least one kind of data it affected.',
  breach_principals: 'Tick whose data it affected.',
  breach_count: 'Give the number of people as a whole number, or leave it empty.',
  breach_facts: 'Give the time it was contained or the number of people, or both.',
  breach_step: 'Choose the step, give when it was taken and what was done (3 to 2,000 characters).',
  breach_notice: 'Choose the notice and whether it was sent or is not owed.',
  breach_notice_time: 'Give when it was sent or decided, in India time.',
  breach_notice_channel:
    'Say how it was sent (2 to 200 characters, one line); the reference likewise.',
  breach_notice_body: 'Give the text as sent, or counsel’s reason (20 to 8,000 characters).',
  breach_extension: 'Give the new deadline in India time and the Board’s reference.',
  breach_close: 'Give a closing note (3 to 2,000 characters).',
  BREACH_CLOSED: 'This breach is closed.',
  BREACH_IN_FUTURE: 'A time cannot be later than now.',
  BREACH_TIMELINE: 'It cannot start after it was found, or be contained before it started.',
  BREACH_NOT_CONTAINED: 'Record when it was contained before closing it.',
  BREACH_NOTICES_OPEN: 'Record every notice, sent or not owed, before closing it.',
  NOTICE_RECORDED: 'That notice is already recorded.',
  NOTICE_TIME: 'A notice is given after the breach was found, and not later than now.',
  EXTENSION_EARLY: 'An extension runs later than the 72-hour deadline.',
  // AMC plans (amc-plans.md §4).
  amc_forbidden: 'You cannot change AMC plans.',
  amc_visits: 'A plan has 1 to 12 visits a year.',
  amc_city: 'Give the city as its name, as customers’ addresses spell it.',
  // The aftersales queue (warranties.md §3, §4, §7).
  aftersales_forbidden: 'Your role can read aftersales requests but not act on them.',
  aftersales_resolution: 'Write a resolution of 3 to 2,000 characters; the customer reads it.',
  aftersales_start: 'Choose one of the free times offered.',
  aftersales_quantity: 'Leave the quantity blank for the whole line, or give 1 to 100000.',
  REQUEST_STATE: 'This request has moved on meanwhile, so that step no longer applies.',
  NOT_A_REVISIT:
    'Only a claim on a vendor’s work, under a warranty still in force, takes a revisit.',
  NO_CALENDAR:
    'This vendor keeps no calendar here, so no revisit can be booked. Call the vendor, or close the request.',
  WARRANTY_RETURN_UNAVAILABLE:
    'A warranty return cannot be opened on this order line. Close the request with advice instead.',
  PACKAGE_INVALID: 'Choose a package of this service that is booked as a quick job.',
  PRICE_TOO_LOW: 'The year’s price is at least ₹1 a visit before GST.',
  PLAN_ARCHIVED: 'An archived plan is no longer sold; it takes no prices.',
  form: 'Something on the form was missing or not valid; check it and try again.',
  reason: 'Give a reason of at least 3 characters.',
  note: 'Write a note of at least 3 characters for the decision.',
  date: 'Choose a delivery date from today up to 60 days on.',
  eway: 'An e-way bill number is 12 digits.',
  vehicle: 'A vehicle number is 4 to 15 letters and digits, like KA01AB1234.',
  photos: 'Add at least one photo of the delivery, and wait for it to finish uploading.',
  received: 'Write the name of whoever took delivery.',
  claim_lines: 'Accept at least one item, and no more of a line than the customer claimed.',
  price_item:
    'Check the item: a variant id (var_…), a price in rupees above zero with at most two decimals, a unit and a minimum of 1 or more.',
  project: 'A project id looks like prj_ followed by 26 letters and digits.',
  seller: 'Choose a seller and a city first.',
  location:
    'Check the location: a code like BLR-1, a name, the address, the city, a two-letter state and a 6-digit PIN code.',
  quantity: 'Quantities are whole numbers from 1 to 100000.',
  forbidden: 'Your role cannot do this. Ask an admin for the access it needs.',
  // Submitting a party for review (network.md §3; FS-05).
  APPLICATION_INCOMPLETE:
    'The application is not complete yet: its details, a verified PAN and its GSTIN or declaration are needed first. Its page lists what is missing.',
  PARTY_LOCKED: 'The party is not a draft any more, so it cannot be submitted. Refresh the page.',
  // Snags, warranties, parties, categories and ranges (ops-projects-catalogue.md, FS-05).
  snag_milestone: 'Choose one of the project’s open milestones.',
  snag_words: 'Give a title of 3 to 120 characters, and what is wrong in up to 1,000.',
  snag_photos: 'Add 1 to 6 photos.',
  UPLOAD_FAILED: 'A photo did not upload; nothing was raised. Try again.',
  warranty_reason: 'Say why, in 3 to 500 characters.',
  CATEGORY_IN_USE: 'It still holds active products or categories. Archive those first.',
  CATEGORY_ARCHIVED: 'Its parent category is archived. Activate the parent first.',
  range_file: 'Choose a JSON file of up to 2 MB.',
  range_json: 'That file is not JSON.',
  range_shape: 'The file holds a list of products (or { "products": [...] }), each with its slug.',
  range_count: 'A file holds 1 to 200 products.',
  // Packages (packages.md §3, §5; ops-projects-catalogue.md, FS-05).
  package_slug: 'Give a slug of lowercase words joined by hyphens, up to 80 characters.',
  package_service: 'Give the service’s code: lowercase letters, digits and _, from a letter.',
  package_words: 'Give a name (2 to 120 characters), a summary (2 to 500) and a tier of up to 40.',
  package_measure: 'Choose the kind and a unit.',
  package_quantity:
    'Give the least and most quantity, more than nothing, to two places, the least first.',
  package_lines:
    'Give 1 to 20 lines, one per line: the work item’s ID and its quantity per unit, each item once.',
  package_minutes: 'A job length is 30 to 480 minutes in steps of 30, or empty.',
  package_city: 'Give the city, in 2 to 80 characters.',
  package_lead: 'Give the lead’s ID, as led_ followed by 26 letters and digits.',
  QUANTITY_OUT_OF_RANGE: 'That quantity is outside the package’s least and most.',
  PACKAGE_NOT_OFFERED:
    'The package is not offered in that city: a line has no platform rate there, or its service cannot be priced.',
  PACKAGE_CHANGED:
    'Someone changed the package since this page loaded. It has been reloaded; try again.',
  pickup_code: 'Enter the 6 digits the seller reads from the driver.',
  PICKUP_CODE_INVALID: 'That is not the driver’s pickup code. Check it with the seller.',
  PICKUP_CODE_EXPIRED: 'That pickup code has expired. Send the driver a new one.',
  PICKUP_CODE_LOCKED: 'Too many wrong codes. Send the driver a new one.',
  PICKUP_CODE_LIMIT:
    'This pickup has had all its codes. Cancel the shipment and book it again with the carrier.',
  PICKUP_ALREADY_CONFIRMED: 'This pickup was already confirmed with its code.',
  review_forbidden:
    'Your role cannot moderate reviews. Ask an admin for the reviews moderator role.',
  review_reason: 'Choose one of the published reasons for rejecting.',
  review_note: 'A note to the customer is optional; if you write one, use 3 to 500 characters.',
  review_state: 'That review is no longer waiting for this decision; it has been reloaded.',
  reply_state: 'That reply is no longer waiting for this decision; it has been reloaded.',
  REPLY_CHANGED:
    'The business changed its reply since you opened it. Read it again before deciding.',
  network_forbidden:
    'Your role can see vendors and sellers but not decide. Ask an admin for network access.',
  party_state: 'That decision is not possible in the party’s state now; it has been reloaded.',
  category_state:
    'That request is no longer waiting for this decision (the seller may have withdrawn it); it has been reloaded.',
  decision_note: 'Write a note of 3 to 1000 characters for the record.',
  // FG-13 (buyer-extras.md §4): brand letters, missing-product requests and merges.
  letter_note: 'Write a note of 3 to 500 characters for the record; the seller sees it.',
  BRAND_ON_PLATFORM:
    'This brand is now on the platform: its own authorisations decide, so the letter cannot be verified.',
  request_product: 'Name the product added: its id (prd_…) or its page’s address.',
  request_note: 'Write why in 3 to 500 characters; the buyer sees it.',
  REQUEST_ANSWERED: 'This request is already answered; it has been reloaded.',
  PRODUCT_NOT_FOUND: 'No product has that id. Check it on the product’s page.',
  merge_form: 'Choose the product to keep and the duplicate to merge into it.',
  merge_same_product: 'A product cannot be merged into itself.',
  merge_other_category: 'Only products in the same category can be merged; move one first.',
  merge_already_merged: 'One of these was already merged into another product.',
  merge_kept_archived: 'The product kept is archived; keep a live one.',
  PRODUCT_MERGED: 'This product was merged into another; open that one instead.',
  tier_form: 'Choose one of the tiers Pricing holds, or none.',
  TIER_UNKNOWN: 'Pricing has no such tier; add its discount under Pricing first.',
  TIER_NOT_ALLOWED: 'Only trade buyers and vendors have a trade tier.',
  pan_override: 'Give the reason for the PAN name override in 10 to 500 characters.',
  OWN_APPLICATION:
    'You created or sent this application for review, so another Ops member approves it (two people per approval).',
  PAN_NAME_MISMATCH:
    'The name on the PAN does not match the legal name. To approve anyway, say why in the override box.',
  warning_reason: 'Choose why you are warning the party.',
  warning_note: 'Write a note of 3 to 500 characters.',
  scorecard_form: 'Choose a record and a reason.',
  scorecard_note: 'Write a note of 10 to 500 characters for the record.',
  scorecard_period: 'Choose a month.',
  SCORECARD_RECORD_UNKNOWN:
    'That indicator no longer counts this record in the window (it may have moved out); it has been reloaded.',
  SCORECARD_ALREADY_EXCLUDED: 'That record is already left out of this indicator.',
  SCORECARD_PERIOD_OPEN: 'That month is not over yet: the live scorecard shows it.',
  SNAPSHOT_NOT_FOUND: 'That month has no snapshot yet.',
  search_short: 'Search with at least 2 characters.',
  NOT_ELIGIBLE:
    'The party cannot be verified yet: see what blocks it under Eligibility, clear that, then try again.',
  pricing_rule:
    'Check the version: a scope like default or service:tiling, a commission as a percentage (a platform fee as a percentage or a fixed rupee amount, not both), and a date from now on.',
  tax_rate:
    'Check the rate: an HSN or SAC code of 2 to 8 digits, a GST slab, and a date from now on.',
  trade_tier:
    'Check the tier: a lowercase name like gold, a scope, a discount from 0 to 100% and a date from now on.',
  volume_rule:
    'Check the rule: a tier, a 90-day spend in rupees above zero with at most two decimals, and a date from now on.',
  rate_card: 'A card needs a name of 2 to 120 characters; a city, if given, is 2 to 80 characters.',
  rate: 'Check the rate: a work item, rupees above zero with at most two decimals, and a date from now on.',
  pricing_forbidden: 'Your role cannot change pricing. Ask an admin for pricing access.',
  market_rates_forbidden: 'Your role cannot refresh market rates. Ask an admin for the access.',
  MARKET_RATES_REFRESHING: 'A refresh is already running. Reload the page in a minute.',
  MARKET_RATES_LEASE_LOST: 'Another refresh took over. Reload the page in a minute.',
  ai_forbidden: 'Your role cannot change AI assists. Ask an admin.',
  ai_quota: 'A daily quota is a whole number from 0 to 100,000.',
  AI_CALL_UNKNOWN:
    'That AI draft is not yours for this ticket from the last day, or it was sent already, so nothing was sent. Your text is still in the box: send it as your own, or ask for a new suggestion.',
  STALE: 'Someone changed this since you opened the page; it has been reloaded. Try again.',
  templates_forbidden: 'Your role cannot do this to templates. Ask an admin for template access.',
  EFFECTIVE_IN_PAST: 'A change takes effect now or later; past prices never change.',
  PRICING_INPUT_INVALID: 'Pricing refused those values; check them and try again.',
  PRICING_RULE_MISSING: 'No commission rule matches those scopes; add a default commission first.',
  TAX_RATE_MISSING: 'No GST rate is set for that HSN or SAC code; add one first.',
  GST_RATE_NOT_ALLOWED:
    'That is not a GST rate in force from that date. The rates in force are in Settings, under Tax and invoices.',
  PRICING_DEDUCTIONS_EXCEED: 'The deductions would exceed what the payee is owed.',
  WORK_ITEM_INACTIVE: 'Rates are for active work items only.',
  RATE_CARD_ARCHIVED: 'This card is archived; make it active to add rates.',
  NOTHING_TO_PUBLISH: 'The latest version is already published.',
  REVIEW_CHANGED:
    'The customer changed this review; it has been reloaded. Read it again, then decide.',
  FORBIDDEN: 'Your role cannot do this. Ask an admin for the access it needs.',
  NOT_FOUND: 'That is no longer there. Refresh the page.',
  NOT_A_SELLER: 'That organisation is not a seller in Network. Onboard it as a seller first.',
  VARIANT_NOT_FOUND: 'A variant id is not in the catalogue. Check the ids and try again.',
  // Offers and stock (docs/design/offers.md §4).
  LOCATION_CODE_TAKEN: 'This seller already has a location with that code. Choose another.',
  LOCATION_NOT_FOUND: 'That location is not this seller’s, or is gone. Refresh the page.',
  LOCATION_INVALID: 'Check the location’s code and PIN code.',
  LOCATION_CLOSED: 'That location is closed; reopen it first.',
  STATE_UNKNOWN: 'The state is not an Indian state code. Use two letters, like KA.',
  OFFER_INVALID: 'The offer was refused; its problems are listed.',
  SYNC_FILE_INVALID: 'The file could not be read as a whole; nothing was saved.',
  PRICE_LIST_INVALID:
    'The price list was refused: each variant once, prices above zero and minimums of 1 or more.',
  INVALID_TRANSITION: 'That step is not possible in the order’s state now. Refresh the page.',
  ORDER_INVALID_STATE: 'That step is not possible in the order’s state now. Refresh the page.',
  ORDER_NOT_CANCELLABLE: 'This order can no longer be cancelled.',
  RECOVERY_NOT_IN_REVIEW:
    'Only a recovery that needs a person is closed by hand; this one is with the system or already done. Refresh the page.',
  STOCK_SHORT:
    'The stock for this order had gone when its payment arrived; it is being cancelled and refunded, so it cannot be accepted.',
  // TD-12 (payment-visibility.md Y8): what a seller owes back.
  RECOVERY_DECIDED: 'Someone decided this recovery already. Refresh the page.',
  // TD-18 (supplier-statements.md S10).
  CORRECTION_DECIDED: 'Someone decided this correction already. Refresh the page.',
  SUPPLIER_ACCOUNT_SCOPED:
    'You work in some cities only: a supplier’s account, figures and corrections cover every city, so staff who work in every city read and decide them.',
  // Invoice matching (invoice-matching.md M11, M12).
  FINDING_CHANGED: 'That finding changed or went since the page was read. Refresh and look again.',
  OVERRIDE_DECIDED: 'This finding was overridden already for these figures.',
  MATCH_FINDINGS_OPEN:
    'A blocking finding stands: override it on the order’s invoice matching, or have the documents put right.',
  override_form: 'Give a reason of 3 to 500 characters for the override.',
  REFERENCE_REQUIRED: 'Give the reference of how it was recovered: a transfer’s or a deduction’s.',
  recovery_form:
    'Choose recovered or waived, write a note of 3 to 500 characters, and a reference of 3 to 100 when recovered.',
  RECOVERY_ORDER_NOT_REFUNDED:
    'This order is still paid. Cancel it from its page so the customer is refunded; the recovery then closes by itself.',
  PAYMENT_IN_PROGRESS: 'The customer’s payment is still open; it lapses if not made.',
  DATE_INVALID: 'Choose a delivery date from today up to 60 days on.',
  EWAY_BILL_REQUIRED:
    'This consignment is above the e-way bill threshold: give the 12-digit e-way bill number from the GST portal.',
  VEHICLE_REQUIRED:
    'This consignment is above the e-way bill threshold: give the 12-digit e-way bill number, or the vehicle number so we generate the e-way bill.',
  GST_SERVICES_UNAVAILABLE:
    'The e-way bill could not be generated just now, so nothing was dispatched. Try again in a minute; the same bill comes back.',
  PROOF_PHOTOS_INVALID:
    'A proof photo is not ready, is not yours or the seller’s, or is on another order.',
  SELLER_INELIGIBLE: 'The seller is no longer a registered seller in Network.',
  SUPPLIER_ADDRESS_MISSING:
    'The seller has no registered business address in Network; add it, then try again.',
  CLAIM_DECIDED: 'This claim was already decided.',
  CLAIM_LINES_INVALID: 'Accept no more of a line than the customer claimed.',
  OWN_REJECT_REQUEST:
    'You asked to reject this claim, so another Ops member approves it (two people per rejection).',
  CLAIM_REJECT_PENDING:
    'A rejection of this claim is waiting for a second Ops member. Approve or decline it first.',
  CLAIM_REQUEST_STALE:
    'That rejection request was already approved, declined or replaced; the page has been reloaded.',
  PROJECT_NOT_CONTRACTED: 'The project is not contracted, so its list cannot change.',
  ALREADY_LISTED: 'That product is already on the list; change its quantity instead.',
  LIST_FULL: 'The list is full; remove a line first.',
  QUANTITY_INVALID: 'Quantities are whole numbers from 1 to 100000.',
  PAYMENTS_UNAVAILABLE: 'Payments are unavailable just now; try again shortly.',
  MEDIA_TYPE_NOT_ALLOWED: 'Photos are JPEG, PNG, WebP or HEIC.',
  MEDIA_TOO_LARGE: 'That photo is too large.',
  MEDIA_QUOTA_EXCEEDED:
    'That is a lot of files for one day; try again tomorrow, or ask us for help.',
  MEDIA_UPLOADER_NOT_ALLOWED: 'That kind of file cannot be added here.',
  MEDIA_MISMATCH: 'That file is not the kind of file it says it is; choose another.',
  RATE_LIMITED: 'Too many tries at once; wait a minute and try again.',
  CONFLICT: 'Something changed meanwhile; refresh and try again.',
  projects_forbidden: 'Your role cannot do this. Ask an admin for projects access.',
  vendor: 'Choose a vendor from the candidates.',
  start: 'Give the new start as a date and time, or leave it empty to keep the job’s own.',
  outcome: 'Choose whether the money goes to the vendor, back to the customer, or part to each.',
  resolve_note: 'Write a note of 3 to 1000 characters for the decision.',
  bulk_none: 'Select at least one row, and no more than 200.',
  JOB_INVALID_STATE: 'That is not possible in the job’s state now. Refresh the page.',
  JOB_RELEASED: 'This job was already paid out.',
  START_IN_PAST: 'Choose a start in the future.',
  VENDOR_DECLINED: 'This vendor declined the job; choose another.',
  VENDOR_NOT_MATCHED: 'This vendor does not serve the site.',
  // TC-06 (service-licences.md SL5, SL6).
  VENDOR_LICENCE_MISSING:
    'A chosen vendor does not hold, verified and in force, a licence this service requires. Its licences are on its network page.',
  LICENCE_NOT_SUBMITTED:
    'This licence was already reviewed; the business sends it again to change it.',
  LICENCE_EXPIRED: 'This licence is past its last day; the business sends the renewed one.',
  VENDOR_INELIGIBLE: 'This vendor cannot take work now.',
  MILESTONE_INVALID_STATE: 'That is not possible in the milestone’s state now. Refresh the page.',
  MILESTONE_RELEASED: 'This milestone was already released.',
  OWN_REQUEST:
    'You asked for this, so another Ops member approves it (two people for decisions that move money). You may withdraw it.',
  DECISION_PENDING:
    'Someone already asked for this. Approve or decline their request instead of asking again; if it was you, with other amounts, withdraw your earlier request first.',
  DECISION_STALE:
    'This changed since it was asked for, so the request was closed. Look again, and ask afresh if it still applies.',
  DECISION_IN_PROGRESS:
    'Another Ops member just approved this and it is being carried out. Refresh in a minute.',
  CANCEL_NEEDS_APPROVAL:
    'Cancelling refunds work the vendor completed, so a second Ops member approves it: ask for the cancel instead.',
  // A project's internal owner (projects.md §11, TP-13).
  owner_forbidden: 'Your role cannot name project owners. Ask an admin for the access it needs.',
  owner_pick: 'Choose who owns the project.',
  owner_reason: 'Say why in 3 to 500 characters.',
  owner_closed: 'The project is completed or cancelled, so its owner stays as it was.',
  // A lead's handoff to a project (projects.md §12, TP-14).
  handoff_forbidden:
    'Starting a project from a lead needs both lead and project access. Ask an admin for it.',
  handoff_customer:
    'Give the customer’s account id (usr_…): find it with Search by the lead’s phone number.',
  handoff_site: 'Give the site’s address id (adr_…): one of the customer’s own addresses.',
  handoff_service: 'Choose one of the services the lead is about.',
  handoff_address: 'That address is not one of this customer’s. Check the id with the customer.',
  handoff_service_unavailable: 'We do not offer this service now, so no project can start for it.',
  LEAD_HAS_PROJECT:
    'This lead already has a live project: open it from the lead’s Projects card. A cancelled one frees the lead.',
  CUSTOMER_NOT_LEAD:
    'That account’s verified phone is not this lead’s number, or the lead belongs to another account. Check who it is.',
  CUSTOMER_REQUIRED:
    'Give the customer’s account id (usr_…): the lead is not linked to an account yet.',
  SERVICE_NOT_ON_LEAD: 'Choose one of the services the lead is about.',
  ADDRESS_OUTSIDE_CITY: 'The site is outside your cities. Ask a colleague who works there.',
  CITY_NOT_LIVE: 'We do not take work in that city yet, so no project can start there.',
  IDENTITY_UNAVAILABLE: 'Customer details did not load, so nothing changed. Try again in a moment.',
  OWNER_NOT_ELIGIBLE:
    'They cannot own a project: an owner is active staff who manages projects. Choose someone else.',
  OWNER_OUTSIDE_CITY:
    'They do not work in this project’s city. Choose someone who does, or ask an admin to add the city to their work.',
  STAFF_UNAVAILABLE: 'Staff details did not load, so nothing changed. Try again in a moment.',
  // Customer revision requests (TP-08).
  revision_forbidden:
    'Your role cannot triage revision requests. Ask an admin for the access it needs.',
  revision_note: 'Say why in 3 to 2000 characters; the customer reads it.',
  REVISION_NOT_OPEN: 'This request was already decided, withdrawn or closed. Refresh the page.',
  disputes_forbidden:
    'Your role cannot decide where disputed money goes. Ask an admin for the disputes access.',
  // A project's handoffs (G1, TP-12).
  SHORTLIST_INVALID: 'Choose one to three vendors; a shortlist of one needs a note saying why.',
  PROJECT_NOT_READY:
    'The project is not waiting for vendors: a quote-path project is matched once a complete inspection report is filed, and none is matched after the contract.',
  SERVICE_UNAVAILABLE: 'The service is no longer offered, so nobody can be matched for it.',
  RESOURCE_UNSUITABLE: 'That calendar does not take this kind of booking; choose another.',
  ISSUE_OPEN: 'An issue is open on a milestone: resolve it before cancelling.',
  shortlist_none: 'Tick at least one vendor to invite.',
  shortlist_many: 'Tick at most three vendors.',
  shortlist_note: 'Say why in 3 to 500 characters: a shortlist of one needs the note.',
  booking_type: 'Choose a consultation or an inspection.',
  booking_time: 'Choose a free time from the list, or a start after now.',
  booking_calendar: 'Choose the field calendar the inspection goes on.',
  booking_reason: 'Say why in 3 to 500 characters; the customer is told.',
  booking_changed:
    'The booking changed meanwhile: it was moved, cancelled or closed. The page shows it as it is now.',
  scheduling_forbidden: 'Your role cannot change bookings. Ask an admin for the scheduling access.',
  project_closed: 'The project is closed, so nothing more is booked or cancelled on it.',
  cancel_reason: 'Say why in 3 to 500 characters; the customer reads it.',
  commission_rate: 'Give the commission as a percentage from 0 to 100, with at most two decimals.',
  commission_reason: 'Say why in 10 to 500 characters; the approver and the audit read it.',
  waive_reason: 'Say why in 3 to 500 characters; the audit reads it.',
  // Calendars (scheduling.md §4, FS-06).
  calendar_name: 'Name the calendar in 2 to 120 characters.',
  calendar_skills: 'Tick at least one kind of booking the calendar takes.',
  calendar_kind: 'Choose whether it is a staff member’s or a vendor’s calendar.',
  calendar_ref: 'A staff calendar names a user id (usr_…); a vendor’s a business id (org_…).',
  hours_form: 'Each working day needs a start before its end.',
  time_off_days: 'Choose the first day, and a last day on or after it.',
  time_off_reason: 'Say why in 2 to 200 characters.',
  booking_subject: 'Name who it is for: a person’s usr_… or a business’s org_… id.',
  booking_location: 'A site visit or a job needs the site’s address id (adr_…).',
  booking_minutes: 'A job’s length is 30 to 480 minutes; other bookings take none.',
  booking_context: 'What it is about is an id such as prj_…, or nothing.',
  CALENDAR_INVALID: 'A staff calendar names a user; a vendor’s names a business.',
  HOURS_INVALID: 'The working week has overlapping or invalid times.',
  TIME_OFF_INVALID: 'Time off ends after it starts.',
  TIME_OFF_CLASHES: 'Bookings fall in that time: move or cancel them first.',
  // Independent assessments (dispute-assessment.md, TP-05).
  assessment_assessor: 'Name the assessor (firm or engineer) in 2 to 120 characters.',
  assessment_scope: 'Say what the assessor is to check, in up to 1,000 characters.',
  assessment_fee: 'Enter the agreed fee in rupees, with at most two decimals (0 for none).',
  assessment_findings: 'Write what the assessor found, in up to 4,000 characters.',
  assessment_fault: 'Choose who the assessor found at fault.',
  assessment_reason: 'Say why in 3 to 500 characters; the audit reads it.',
  ASSESSMENT_PENDING:
    'An independent assessment of this milestone is awaited: file its report or cancel it first.',
  ASSESSMENT_OPEN: 'An assessment of this milestone is awaited already.',
  ASSESSMENT_NOT_OPEN: 'That assessment was reported or cancelled already.',
  ASSESSMENT_FEE_TOO_HIGH: 'That fee is above the most an assessment may cost (Settings).',
  MILESTONE_NOT_IN_ISSUE: 'Only a milestone with an open issue is assessed.',
  FEATURE_OFF: 'This feature is switched off (Settings › Features).',
  // The defect-liability holdback (defect-holdback.md, FN TP-08).
  holdback_amount: 'Enter an amount in rupees above ₹0 and at most what the holdback holds.',
  holdback_reason: 'Say which defects were not fixed, in 10 to 1,000 characters.',
  HOLDBACK_NOT_DEDUCTIBLE: 'Only a holdback held after handover can be used against defects.',
  DEDUCTION_PENDING: 'A deduction is already waiting for a second staff member.',
  DEDUCTION_INVALID: 'A deduction takes more than ₹0 and at most what the holdback holds.',
  NO_DEDUCTION_PENDING: 'No deduction is waiting; refresh the page.',
  HOLDBACK_CHANGED: 'The holdback changed just now; refresh the page and look again.',
  work_done_form:
    'For each milestone you pay work done from, give the amount in rupees (at most two decimals) and say how you valued it in 10 to 1000 characters.',
  WORK_DONE_INVALID:
    'That work done does not fit: pay more than ₹0 and less than what the milestone holds (at least any inspection credit in it), only from a milestone paid in and not yet released, valued from the project’s own photos.',
  WORK_DONE_OFF:
    'Paying the vendor for work done on cancellation is turned off in the settings: ask to cancel with a full refund.',
  INSPECTION_FEE_NOT_WAIVABLE:
    'This inspection fee can no longer be waived: it is earned, refunded or being refunded.',
  OVERRIDE_PENDING:
    'A change of this project’s commission already waits. Approve, decline or withdraw it first.',
  COMMISSION_UNCHANGED: 'That is the rate that applies now.',
  OVERRIDE_BLOCKED_BY_UNSIGNED_VERSION:
    'A contract version printing another commission waits to be signed. Approve once it is signed or voided.',
  COMMISSION_NOT_FIXED:
    'This project’s contract does not fix its commission: each release takes the rule in force then.',
  decline_note: 'Say why in 3 to 1000 characters.',
  split_amount:
    'Give the part back to the customer in rupees, more than ₹0, with at most 2 decimals.',
  split_range:
    'The part back to the customer must be less than what is held. To give it all back, choose the refund instead.',
  SPLIT_INVALID:
    'That split no longer fits what is held. Refresh the page: if part of the hold was refunded meanwhile, decline the request and decide again.',
  SPLIT_REFUND_FAILED:
    'The refund to the customer failed, so nothing was paid to the vendor. Decline this request and ask again.',
  finance_forbidden: 'Your role cannot do this in Finance. Ask an admin for the access it needs.',
  run_date: 'Choose a day as a date.',
  break_action: 'Choose whether to explain the break or write it off.',
  write_off_entry: 'Choose the approved write-off entry this break is written off against.',
  refund_amount:
    'Give the refund in rupees, above zero with at most two decimals, and no more than is left on the hold.',
  dispute_ref: 'Give the dispute’s reference, up to 64 letters, digits, - or _.',
  entry_kind: 'Choose what kind of entry this is.',
  entry_description: 'Describe the entry in 5 to 500 characters.',
  entry_reverses: 'A reversal names the journal entry it reverses, like je_….',
  entry_lines_few: 'An entry needs at least two lines.',
  entry_lines_many: 'An entry has at most 50 lines.',
  entry_line:
    'Each line needs an account and either a debit or a credit in rupees above zero; a party is an id like org_….',
  entry_unbalanced: 'The debits and the credits must add up to the same amount.',
  period: 'Choose a period from a start day to an end day no more than a year later.',
  month: 'Choose a month.',
  quarter: 'Choose a financial year like 2026-27 and a quarter from 1 to 4.',
  MAKER_CHECKER:
    'You asked for this, so someone else in Finance must approve it. It is waiting for them.',
  NOT_PENDING: 'This was already decided by someone else; the page has been reloaded.',
  // Set-offs (money-edges.md M2, FG-12).
  WRITE_OFF_REQUESTED:
    'Someone already asked to write this off. It is waiting for a second Finance person.',
  WRITE_OFF_NOT_REQUESTED: 'No write-off of this is waiting any more; the page has been reloaded.',
  SET_OFF_CLOSED: 'This set-off is no longer open: it was recovered, written off or cancelled.',
  // A price increase stuck paid (money-edges.md M5, FG-12).
  debit_clear_form: 'Choose to issue or void, and give a reason of 3 to 500 characters.',
  DEBIT_NOTE_INVALID_STATE:
    'This price increase is no longer waiting for its debit note; the page has been reloaded.',
  DEBIT_NOTE_NOT_ISSUED:
    'Payments did not issue the debit note. Void the increase instead, with a reason.',
  DEBIT_NOTE_VOIDING: 'This price increase is being voided: void it again to finish.',
  SET_OFF_OPEN:
    'This is set off against the seller’s payouts. Finance writes it off under Set-offs if it cannot be recovered.',
  BREAK_NOT_OPEN: 'This break was already cleared; the page has been reloaded.',
  WRITE_OFF_ENTRY_REQUIRED:
    'A write-off needs an approved write-off entry. Propose one under Manual entries; once another person approves it, choose it here.',
  WRITE_OFF_AMOUNT_MISMATCH:
    'That write-off entry is for a different amount than this break. Choose the entry for exactly this amount, or propose one.',
  WRITE_OFF_ENTRY_USED:
    'That write-off entry already cleared another break. Each break needs its own approved entry.',
  ENTRY_UNBALANCED: 'The debits and the credits must add up to the same amount.',
  ENTRY_INVALID: 'Lines must not be zero.',
  ACCOUNT_UNKNOWN: 'An account on the entry is not in the chart of accounts.',
  ACCOUNT_INACTIVE: 'An account on the entry is closed.',
  PARTY_REQUIRED:
    'A line’s account is kept per party: give the party (customer, vendor or seller).',
  PARTY_NOT_ALLOWED: 'A line’s account is not kept per party: leave its party empty.',
  ALREADY_REVERSED: 'That entry is already reversed, or a reversal of it is waiting for approval.',
  REFUND_EXCEEDS_HOLD: 'That is more than is left on the hold to refund.',
  HOLD_DISPUTED: 'This hold is disputed; only Finance can refund it, with a second approver.',
  HOLD_INVALID_TRANSITION: 'That is not possible in the hold’s state now. Refresh the page.',
  REFUND_IN_PROGRESS: 'A refund on this hold is not finished yet.',
  PAYOUT_NOT_FAILED: 'This payout is not failed any more; the page has been reloaded.',
  RETRY_REQUESTED:
    'Someone in Finance already asked to retry this payout. Approve or decline their request instead.',
  RETRY_NOT_REQUESTED:
    'That retry request was already approved, declined or withdrawn; the page has been reloaded.',
  SUBMERCHANT_OUTDATED:
    'The payee’s business details changed, so nothing is paid until its new payout account replaces the old one. The money stays held.',
  SUBMERCHANT_NOT_ACTIVE:
    'The payee’s payout account is not active at the payment aggregator yet, so it cannot be paid.',
  DAY_NOT_OVER:
    'A day is imported and reconciled once it is over in India: choose yesterday or earlier.',
  DAY_INVALID: 'That is not a calendar day; choose a date.',
  SHARE_NOT_FAILED: 'This share is not failed any more; the page has been reloaded.',
  STATEMENT_INVALID:
    'The escrow bank’s statement for that day is not usable (wrong day, or a line that is not well formed). Nothing was imported; ask the bank and try again.',
  ESCROW_BANK_NOT_CONFIGURED:
    'No escrow bank is set up yet: bank escrow starts once a bank escrow partner is signed.',
  PROVIDER_UNAVAILABLE:
    'The payment aggregator is not answering. Nothing was recorded; try again shortly.',
  PROVIDER_REJECTED: 'The payment aggregator refused this. Nothing was recorded.',
  IDEMPOTENCY_MISMATCH:
    'This form was already sent with other values. Reload the page and try again.',
  PERIOD_INVALID: 'Choose a period from a start day to an end day no more than a year later.',
  VALIDATION_FAILED: 'Something on the form was missing or not valid; check it and try again.',
  support_forbidden: 'Your role can read the desk but not act on tickets. Ask an admin for access.',
  support_body: 'Write 2 to 4,000 characters.',
  support_subject: 'Give the ticket a subject of 3 to 200 characters.',
  support_docket: "Give NCH's docket number: letters, digits, / and -, up to 40 characters.",
  support_docket_taken: 'A ticket with this NCH docket number is already logged: open that one.',
  support_nch_kind: 'A complaint from the National Consumer Helpline is logged as a grievance.',
  support_docket_unexpected:
    'Only a complaint from the National Consumer Helpline has a docket number.',
  support_customer:
    'A customer id looks like usr_ followed by 26 letters and digits; or leave it empty.',
  support_links:
    'Check the links: ids like prj_…, pms_… (with its project), qjb_… and mto_…; a hold or conversation reference is up to 64 letters, digits, - or _.',
  support_team: 'Choose a team.',
  support_status: 'Choose a status.',
  support_issue: 'Describe the issue in 10 to 2,000 characters.',
  macro_unavailable: 'That macro could not be filled in; write the reply yourself.',
  ticket_state: 'That is not possible in the ticket’s state now; it has been reloaded.',
  dispute_released:
    'Already paid out, so nothing is left to freeze. Keep the ticket and escalate to Finance for a goodwill decision.',
  LINK_NOT_FOUND: 'A link is not the customer’s, or the milestone is not on that project.',
  TICKET_CLOSED: 'This ticket is closed; log a new one.',
  RESOLUTION_REQUIRED: 'Say how it was resolved: the customer receives these words.',
  NO_CUSTOMER: 'This caller has no account, so a reply cannot reach them. Add a note instead.',
  TICKET_NOT_OPEN: 'Only an open ticket is escalated.',
  NOTHING_TO_DISPUTE: 'Link a milestone (with its project) or a quick job first.',
  PHOTO_NOT_ALLOWED: 'A photo or signature was not taken for this inspection.',
  PHOTO_LOST: 'A photo is no longer on this phone; inspect again.',
  PROJECT_CLOSED: 'The project is closed, so it takes no report.',
  BOOKING_NOT_FOR_PROJECT: 'That site visit is for another project.',
  TEMPLATE_NOT_FOUND: 'No inspection checklist is published for this service.',
  IDEMPOTENCY_KEY_REUSED: 'This report was already sent with other answers; inspect again.',
  // QC checks and snags (qc-snags-handover.md §6).
  SNAGS_OPEN:
    'Open snags hold this release: they are fixed and verified, or the customer accepts them in writing, first.',
  QC_CHECKLIST_MISSING: 'This milestone’s contract has no quality checklist to check against.',
  QC_RESULTS_INVALID: 'Answer every point; a failed one needs a note and a photo.',
  QC_UNSUPPORTED: 'This phone’s field mode is out of date; reload it and check again.',
  MILESTONE_SETTLED:
    'This milestone’s money has gone already, so it takes no snag; raise it with Support.',
  // Delay terms (delay-terms.md §4).
  holdup_note: 'Say why in 10 to 500 characters; both parties see it.',
  HOLDUP_INVALID_STATE: 'This hold-up was already decided or withdrawn.',
  DELAY_TERMS_CHANGED: 'The hold-up changed meanwhile; look at it again.',
  DELAY_NOTE_INVALID: 'Say why in 10 to 500 characters.',
  HANDOVER_DONE: 'The handover is done: the delay terms can no longer change.',
  SNAG_NOT_YOURS: 'Only who raised this snag can do that; the customer verifies their own.',
  PROJECT_NOT_ACTIVE: 'This project is not under way.',
  PHOTOS_INVALID: 'Attach between one and six photos.',
  // Inspection reports (inspection-reports.md §3, §7).
  NO_SURVEY:
    'This inspection has no rooms measured, so there is nothing to draft from. Write it yourself.',
  ROOM_UNKNOWN: 'The report names a room that is not in the survey. Reload and try again.',
  REPORT_SUPERSEDED:
    'A newer inspection was filed for this project, so this report can no longer be approved. Write the report for the newer one.',
  report_stale:
    'Someone else saved this report since you opened it. Copy anything you need, then reload to see their version.',
  report_approved_already: 'This report is approved already and cannot change.',
  report_forbidden: 'Your role cannot write or approve inspection reports.',
  report_ai_used:
    'That AI draft could not be named on this report (it is from another day or was used already). Save it as your own words, or draft again.',
  // Marketplace operations (marketplace-operations.md §4, §7).
  catalogue_forbidden:
    'Your role can see the catalogue but not change it. Ask an admin for catalogue access.',
  product_status: 'Choose one of the states the product can move to.',
  product_state: 'That is not possible from the product’s state now; it has been reloaded.',
  takedown_reason:
    'Archiving a live product takes it down: say why in 3 to 500 characters (kept in the audit).',
  status_reason: 'A reason is optional; if you give one, use 3 to 500 characters.',
  offer_reason: 'Say why the offer comes down in 3 to 500 characters; the seller sees it.',
  offer_state: 'That offer is already taken down, or already restored; it has been reloaded.',
  slug: 'A slug is 2 to 120 lowercase letters and digits joined by single hyphens, like monsoon-kitchens.',
  collection_title: 'Give the collection a title of 2 to 120 characters.',
  collection_description: 'Keep the description to 2,000 characters.',
  collection_products: 'List each product once, by its id (prd_…) or exact SKU, at most 60.',
  collection_product: 'That is not a product id (prd_…) or a SKU.',
  collection_duplicate: 'That product is already in the collection.',
  collection_full: 'A collection holds at most 60 products; remove one first.',
  collection_categories: 'Place the collection on at most 20 category pages.',
  collection_sku: 'A SKU in the list matches no product. Check it, or use the product id.',
  collection_state: 'That is not possible in the collection’s state now; it has been reloaded.',
  collection_styles: 'Tag a collection with at most 3 styles and 3 rooms from the lists.',
  // Smart collections (recommendations.md RC5): the problems are marked under each field.
  rule_invalid: 'The rule does not fit the category: fix the fields marked under the rule.',
  rule_refused:
    'The rule does not fit the catalogue now: check its category, filters and limit, then save again.',
  // The style quiz (style-quiz.md ST1, §4).
  style_code:
    'Choose style or room, and give a code of 2 to 40 lowercase letters, digits and _, starting with a letter.',
  style_label: 'Give it a label of 2 to 60 characters.',
  // Listing checks and sellers' words (listing-extraction.md §4).
  flag_note: 'Say why the listing is fine in 3 to 500 characters (kept in the audit).',
  flag_state: 'That flag was decided or cleared meanwhile; it has been reloaded.',
  jargon_key: 'Give the detail’s key: lowercase letters, digits and _, starting with a letter.',
  jargon_term: 'Give the seller’s word in 1 to 60 characters, with letters or digits.',
  jargon_value: 'Give the standard value in 1 to 100 characters.',
  JARGON_EXISTS:
    'That word is in the list already for this detail and place; change it in its row.',
  JARGON_INVALID:
    'For one category, the detail must be one of its attributes and the value one of its options.',
  style_code_taken:
    'A style or room of that kind has that code already; change it in its row, or choose another code.',
  style_tags: 'Choose the photo’s style and room from the lists.',
  style_alt: 'Describe the photo for people who cannot see it, in 1 to 120 characters.',
  style_photo:
    'Upload the photo, or give the media id (med_…) of a catalogue image already uploaded.',
  STYLE_TAG_UNKNOWN:
    'Use only active styles and rooms. One was archived meanwhile; reload the page and choose again.',
  STYLE_IMAGE_TAKEN: 'That photo is already in the quiz; edit it in the list instead.',
  // The room visualiser (room-visualiser.md V1–V3).
  scene_name: 'Give the scene a name of 2 to 80 characters.',
  scene_room: 'Choose the room the photo shows.',
  scene_photo:
    'Upload the room photo, or give the media id (med_…) of a catalogue image already uploaded.',
  scene_surfaces:
    'Check the surfaces: each needs a key, a label, at least one material, four corners on the photo and a size of 0.5 to 30 m each way.',
  SCENE_INVALID:
    'The surfaces are not right yet: mark each one’s corners top left, top right, bottom right, bottom left without crossing, large enough to see, with materials its kind takes.',
  SCENE_PHOTO_NOT_READY: 'The photo is still being processed. Try again in a minute.',
  texture_material: 'Choose tile, laminate, wallpaper or paint.',
  texture_colour: 'Give paint a colour like #a1b2c3.',
  texture_image:
    'Upload the texture image, or give the media id (med_…) of a texture uploaded before.',
  texture_size: 'Give the real size of one repeat of the image: 20 to 5,000 mm each way.',
  TEXTURE_INVALID:
    'Paint takes a colour only; anything else takes an image and the real size of one repeat.',
  VARIANT_UNKNOWN: 'That variant is not this product’s; reload the page and choose again.',
  MEDIA_UNKNOWN: 'That is not a public catalogue image. Upload it here, or check the media id.',
  spec_keys_unknown:
    'Choose only attributes this category has, its own or inherited. Reload the page and choose again.',
  spec_keys_too_many: 'Choose at most 8 attributes to match on.',
  SPEC_KEYS_INVALID:
    'This category no longer has one of those attributes. Reload the page and choose again.',
  category_missing: 'That category is no longer in the catalogue.',
  installation_package_unknown:
    'Choose one of the packages listed. Reload the page and choose again.',
  INSTALLATION_PACKAGE_INVALID:
    'That package is not booked as a quick job. Give it a job length and publish it, or choose another.',
  proposal_category: 'Choose the category the product goes in: one with none below it.',
  proposal_hsn: 'The HSN code is 4, 6 or 8 digits.',
  proposal_title: 'A title, if you change it, is 3 to 200 characters.',
  proposal_brand: 'A brand, if you change it, is at most 100 characters.',
  PROPOSAL_FIELDS_INVALID:
    'The seller’s title or brand does not fit a product: give a title of 3 to 200 characters and a brand of at most 100.',
  proposal_note: 'A note is optional, up to 500 characters.',
  proposal_reject_note: 'Say why in 3 to 500 characters; the seller sees it.',
  proposal_state: 'That proposal was already decided or withdrawn; it has been reloaded.',
  // The seller's photos chosen as the draft product's images (operations-gaps.md §3, O5).
  proposal_images: 'Choose at most 8 of the seller’s photos, each once.',
  PROPOSAL_PHOTOS:
    'A chosen photo is not one the seller sent with this proposal. Reload the page and choose again.',
  PHOTO_NOT_READY:
    'A chosen photo is still being processed. Accept again in a minute, or leave that photo out.',
  // Presales review of vendors' quotes (operations-gaps.md §3).
  quote_note: 'Write a note of 3 to 1,000 characters for the vendor; they read it.',
  quote_missing: 'That quote version is not on this project. Open it again from the review queue.',
  QUOTE_SUPERSEDED:
    'The vendor has sent a newer version since this one, so this one is no longer reviewed. Review the newer version instead.',
  QUOTE_NOT_IN_REVIEW:
    'This version is no longer waiting for review: someone decided it, the 4-hour window released it, or the vendor withdrew it. The page shows it as it is now.',
  PROJECT_NOT_QUOTING:
    'The project no longer takes quotes (it is contracted or cancelled), so this version cannot reach the customer.',
  SLUG_TAKEN: 'Another product or collection already has this slug. Choose another.',
  CATEGORY_UNKNOWN: 'A category is no longer in the catalogue. Refresh the page and choose again.',
  CATEGORY_NOT_LEAF: 'Products live in the lowest categories: choose one with none below it.',
  COLLECTION_INVALID:
    'A published collection holds only live products: publish them first, or remove those not live.',
  COLLECTION_EMPTY: 'Add at least one product before publishing.',
  PRODUCT_UNKNOWN: 'A product id is not in the catalogue. Check the list and try again.',
  PRODUCT_INVALID: 'The product cannot be published yet: fix the problems listed on it first.',
  CURSOR_INVALID: 'That page of results is out of date; search again.',
  NOTE_INVALID: 'Write a note of 3 to 1,000 characters.',
  ACCEPT_WINDOW_CLOSED: 'The time to accept has passed; the order is cancelled and refunded.',
  ORDER_DISPATCHED:
    'It has left the seller, so it cannot be cancelled. Wait for the delivery or the return.',
  RETURN_PICKED_UP: 'The goods were already collected; the return goes on.',
  ORDER_RELEASED: 'This order was already paid out to the seller.',
  LOGISTICS_UNAVAILABLE:
    'The carrier is not answering just now; nothing changed. Try again shortly.',
  // Shipments, holidays and parcel sizes (logistics.md §4; ops-logistics-finance.md, FS-04).
  shipment_reference:
    'Choose what the shipment is for and give its ID, as mto_ followed by 26 letters and digits.',
  shipment_seller: 'Give the seller’s business ID, as org_ followed by 26 letters and digits.',
  shipment_address:
    'Complete both addresses: a name, a first line of 3 characters or more, a city, a two-letter state, a six-digit PIN code and a contact with a ten-digit mobile.',
  shipment_items:
    'Give each item on its own line: the variant’s ID and a quantity, each variant once.',
  shipment_value: 'Give the consignment’s value in rupees, more than nothing.',
  shipment_lead_days: 'Lead days are 0 to 60, or leave them empty.',
  shipment_reason: 'Say why, in 3 to 500 characters.',
  NOT_SERVICEABLE: 'The carrier does not serve that pickup or delivery PIN code.',
  PARCEL_UNKNOWN:
    'An item has no weight and size, and neither has its category: set the category’s parcel first.',
  PICKUP_UNKNOWN: 'The seller has no registered address to collect from.',
  SHIPMENT_PICKED_UP:
    'The carrier has collected it, so it cannot be cancelled. A return handles it.',
  EWAY_BILL_INVOICE_REQUIRED:
    'The consignment is above ₹50,000: give the seller’s twelve-digit e-way bill number to book it.',
  EWAY_BILL_INVALID: 'An e-way bill number is twelve digits.',
  INVOICE_MISMATCH: 'The invoice’s value is not the consignment’s declared value.',
  holiday_date: 'Choose a real day.',
  holiday_name: 'Name the holiday in 2 to 100 characters.',
  parcel_category: 'Choose a category.',
  parcel_size:
    'Give the weight in kilograms (up to 5,000) and each side in millimetres (1 to 20,000).',
  // E-invoices (adaptability.md §4.4.1; FS-04).
  einvoice_reason: 'Choose the IRP’s reason and write a remark of 3 to 100 characters.',
  EINVOICE_NOT_FAILED:
    'Only a document the IRP refused is sent again. The page shows where it stands now.',
  EINVOICE_NOT_REGISTERED: 'This invoice has no IRN to cancel.',
  EINVOICE_CANCEL_WINDOW_CLOSED:
    'The IRP cancels an IRN only within 24 hours of its acknowledgement. Issue a credit note instead.',
  EINVOICE_PROVIDER_MISSING:
    'The e-invoicing provider that registered this IRN is not configured, so it cannot be cancelled now.',
  EINVOICE_PROVIDER_CHANGED:
    'The IRN was registered through another provider, which is no longer configured.',
  EINVOICE_UNAVAILABLE: 'The IRP cannot be reached just now; nothing changed. Try again shortly.',
  EINVOICE_CANCEL_REFUSED:
    'The IRP refused the cancellation. Its reason is on the invoice’s record.',
  // Levy rates (adaptability.md §4.2; FS-04).
  levy_rate_form:
    'Choose a levy, give a 4 to 8 digit HSN or SAC, a rate (or an amount per unit with its UQC), a later day and the notification it comes from.',
  EFFECTIVE_TOO_SOON: 'A levy rate takes effect from a later day, never the day it is added.',
  LEVY_UNKNOWN: 'That levy is not in force from that day. Finance adds it to the levies first.',
  LEVY_RATE_INVALID:
    'That rate does not fit the levy’s computation: a percentage, an amount per unit with its UQC, or both, as the levy is charged.',
  LEVY_RATE_NOT_ALLOWED: 'That rate is above the ceiling two people set on the levy.',
  // The lead inbox (docs/design/crm.md §3, §5, §11).
  crm_forbidden: 'Your role can read leads but not work them. Ask an admin for CRM access.',
  crm_admin_forbidden:
    'Only CRM admins change agents, scripts and quick replies. Ask an admin for the access.',
  lead_channel: 'Choose a call, a referral or a walk-in.',
  lead_phone: 'Give the phone number, with or without +91, in 8 to 20 characters.',
  lead_name: 'A name, if given, is 2 to 120 characters.',
  lead_email: 'That email address does not look right; check it or leave it empty.',
  lead_service:
    'A service code is lowercase letters, digits and _, like tiling; or leave it empty.',
  lead_city: 'A city, if given, is 2 to 80 characters.',
  lead_pincode: 'A PIN code is 6 digits and does not start with 0.',
  lead_message: 'Keep what they asked for to 2,000 characters.',
  lead_status: 'Choose a stage the lead can move to from where it is.',
  lead_reason: 'Say why in 3 to 500 characters: closing as lost or junk needs a reason.',
  lead_agent: 'Choose an agent from the list, or nobody.',
  lead_activity: 'Choose a call or a note, and write 2 to 4,000 characters.',
  lead_qualification:
    'Choose a budget, a timeline and a property type, give the services as codes like tiling (1 to 20), and a brief of 10 to 4,000 characters.',
  lead_follow_up: 'Choose a follow-up time after now and within 90 days.',
  lead_follow_up_note: 'Keep the follow-up note to 500 characters.',
  lead_booking: 'Choose a consultation or a site visit.',
  lead_booking_customer:
    'Give the customer’s account id (usr_…): find it with Search by their phone or email.',
  lead_booking_time: 'Choose a start time after now.',
  lead_booking_site:
    'A site visit names its calendar (rsc_…) and the site’s address (adr_…); ids only.',
  lead_state: 'That move is not possible from the lead’s stage now; it has been reloaded.',
  booking_unavailable: 'Booking is not switched on in this environment.',
  agent_form:
    'Check the agent: a staff user id (usr_…), a name of 2 to 120 characters, and at most 20 cities of 2 to 80 characters each.',
  snippet_form:
    'Check it: a kind, a title of 2 to 120 characters, the text in 2 to 2,000, and a service code like tiling or none.',
  PHONE_INVALID: 'That is not a phone number we can call. Check the digits.',
  QUALIFICATION_REQUIRED:
    'Save the qualification first: a lead is qualified, and booked, only with one on record.',
  LEAD_CLOSED: 'This lead is closed. Reopen it first.',
  LEAD_START_OFF:
    'Starting projects from leads is turned off (Settings › Projects › Leads); the customer requests the project.',
  REASON_REQUIRED: 'Say why the lead is closed.',
  LEAD_OPEN_ELSEWHERE:
    'This number already has another open lead, so this one cannot reopen. Work that one instead.',
  FOLLOW_UP_OUT_OF_RANGE: 'Choose a follow-up time after now and within 90 days.',
  LEAD_ALREADY_BOOKED:
    'This lead already has an upcoming booking of that type; reschedule that one instead.',
  SLOT_TAKEN: 'That time was just taken; choose another.',
  SLOT_UNAVAILABLE: 'That time is not free on the calendar; choose another.',
  RESOURCE_REQUIRED: 'Name the calendar (rsc_…) the visit is booked on.',
  BOOKING_INVALID:
    'Scheduling refused the booking: a site visit needs the site’s address, and the time must fit the calendar.',
  // Sponsored campaigns (sponsored-placement.md §3).
  ads_forbidden: 'Your role can see sponsored campaigns but not change them.',
  ads_invoices_forbidden: 'Only Finance issues ad invoices by hand.',
  ad_void_form:
    'Choose the campaign’s day and say why its clicks are voided (3 to 500 characters).',
  AD_DAY_INVOICED: 'That month is already invoiced; its clicks cannot be voided now.',
  seller_promotion_form:
    'Give the promotion’s id (prm_ and 26 letters or digits) and why it is ended (3 to 500 characters).',
  NOTE_REQUIRED: 'Say why: the note is shown to the person it concerns.',
  // Promotions (docs/design/promotions.md §3, §6, P7).
  promotions_forbidden:
    'Your role can see promotions but not change them. Ask an admin for promotions access.',
  promotion_name: 'Give the promotion a name of 3 to 80 characters; customers see it.',
  promotion_kind:
    'Choose a coupon code, an automatic discount, a first-order offer or no-cost EMI.',
  promotion_code:
    'A coupon’s code is 4 to 20 letters and digits, like DIWALI500. Only a coupon has a code.',
  promotion_benefit:
    'Give the discount as a percentage above 0 and at most 90% (with an optional cap in rupees), or as a fixed amount in rupees: one of the two, not both.',
  promotion_tenures:
    'No-cost EMI covers plan lengths from 3, 6, 9, 12, 18 and 24 months, each once, like "3, 6"; it has no percentage or fixed discount.',
  promotion_minimum:
    'The minimum cart is in rupees, zero or more with at most two decimals; empty for none.',
  promotion_scope:
    'Categories are ids like cat_… and brands are names of up to 80 characters, at most 50 of each, separated by commas.',
  promotion_dates: 'Choose a start and an end as dates and times, the end after the start.',
  promotion_budget: 'Give the budget in rupees, above zero with at most two decimals.',
  promotion_limits:
    'Uses per customer are a whole number from 1 to 100; uses in all, if limited, from 1 to 1,00,00,000.',
  promotion_owner:
    'A customer’s account id looks like usr_ followed by 26 letters and digits; or leave it empty.',
  promotion_frozen:
    'A running promotion keeps what customers were promised: only its name, a later end and a higher budget can change. Pause or end it instead.',
  promotion_state:
    'That is not possible from the promotion’s state now; it has been reloaded. Try again.',
  PROMOTION_FROZEN:
    'A running promotion keeps what customers were promised: only its name, a later end and a higher budget can change. Pause or end it instead.',
  PROMOTION_ENDED: 'An ended promotion does not change. Make a new one instead.',
  PROMOTION_INVALID:
    'Those terms were refused: a coupon needs a code, a percentage is at most 90%, amounts are above zero, and it ends after it starts.',
  COUPON_CODE_TAKEN:
    'Another coupon that has not ended has that code. Choose another code, or end that coupon first.',
  // A promoted hold's refund (promotions.md §5, P5).
  refund_contribution:
    'Give the platform’s contribution back in rupees, zero or more with at most two decimals; empty for none.',
  CONTRIBUTION_EXCEEDS_HOLD:
    'That is more of the platform’s contribution than is left on this hold to return.',
  REFUND_EXCEEDS_PAID:
    'That is more than the customer paid into this hold and has not had back: the rest is the platform’s contribution. Put that part under the platform’s contribution back.',
  // Referrals and the programme (docs/design/growth.md §3, §4, G6).
  growth_forbidden:
    'Your role can see referrals and the programme but not change them. Ask an admin for growth access.',
  referral_reason: 'Give a reason of 3 to 500 characters for voiding it; it stays on its record.',
  referral_state:
    'That referral has moved on since the page loaded; it has been reloaded. Only one not yet rewarded can be voided, and only a qualified one approved.',
  programme_stale:
    'Someone saved the programme since you opened it; this page now shows their version. Check it, then make your change again.',
  programme_reward: 'Give each reward in rupees, above zero with at most two decimals.',
  programme_minimum:
    'Give each minimum order in rupees, zero or more with at most two decimals; 0 for none.',
  programme_trade_points: 'Points for a trade referral are a whole number from 0 to 1,00,000.',
  programme_earn:
    'Points earned per ₹100 are a whole number from 0 to 100; 0 stops trade accounts earning.',
  programme_point_value: 'A point is worth from ₹0.01 to ₹99.99.',
  programme_expiry: 'Points expire after a whole number of months from 1 to 60.',
  programme_min_redeem: 'The fewest points redeemed at once is a whole number from 1 to 10,00,000.',
  // Trades, services and work items (docs/design/services-and-pages.md §1, §4).
  trades_forbidden:
    'Your role can see trades but not change them. Ask an admin for network access.',
  classify_forbidden:
    'Only an admin classifies trades, after finance and compliance have checked the reading.',
  trade_code:
    'A trade code is 2 to 40 lowercase letters, digits and _, starting with a letter, like solar_install. It never changes.',
  trade_name: 'Give the trade a name of 2 to 60 characters.',
  trade_description: 'Keep the description to 300 characters.',
  trade_taken: 'A trade with this code exists already. Choose another code.',
  TRADE_INVALID: 'A trade code is lowercase letters, digits and _, starting with a letter.',
  classify_choice: 'Choose whether unregistered vendors may take the trade.',
  classify_note:
    'Write the GST reading behind the choice in 10 to 500 characters; it is kept in the audit log.',
  position: 'The order is a whole number from 0 to 10,000; lower ones are listed first.',
  description: 'Keep the description to 2,000 characters.',
  service_code:
    'A service code is 2 to 40 lowercase letters, digits and _, starting with a letter, like solar_rooftop. It never changes.',
  service_name: 'Give the service a name of 2 to 80 characters.',
  service_trade: 'Choose the trade whose vendors do this work.',
  service_sac: 'A SAC code is six digits starting with 99, like 995461.',
  // Warranty terms (warranties.md §2).
  warranty_terms: 'Give the warranty months and terms together, or leave both blank for none.',
  warranty_months: 'A warranty runs 1 to 120 months.',
  warranty_terms_long: 'Keep the warranty terms to 2,000 characters.',
  WARRANTY_TERMS_INVALID: 'Give the warranty months and terms together, or leave both blank.',
  VERSION_CONFLICT: 'Someone changed this meanwhile; reload and try again.',
  service_taken: 'A service with this code exists already. Choose another code.',
  SERVICE_INVALID:
    'That trade is not active. Choose an active trade, or restore it under Trades first.',
  SAC_RATE_MISSING:
    'Pricing has no GST rate for this SAC code. Add the rate under Fees and commission first, or check the code.',
  SERVICE_IN_USE: 'Deactivate the service’s work items first; it has active ones.',
  SERVICE_ARCHIVED: 'The service is inactive: activate it before adding or activating work items.',
  work_item_name: 'Give the work item a name of 2 to 160 characters.',
  work_item_unit: 'Choose the unit the work item is priced by.',
  work_item_taken: 'This service already has a work item with that name.',
  // Service groups and service pages (services-and-pages.md §2, §4).
  group_code:
    'A group code is 2 to 40 lowercase letters, digits and _, starting with a letter, like energy. It never changes.',
  group_name: 'Give the group a name of 2 to 60 characters.',
  group_summary: 'Keep the group’s summary to 300 characters.',
  group_image: 'Choose one image, or give a media id like med_ followed by 26 letters and digits.',
  group_taken: 'A group with this code exists already. Choose another code.',
  group_image_not_public: 'That image is not a public catalogue image. Upload it here instead.',
  service_slug:
    'An address is lowercase letters and digits in words joined by single hyphens, like rooftop-solar, up to 120 characters.',
  service_slug_taken:
    'A group or another service page already has this address. Choose another; they share /services/.',
  page_headline: 'Give the page a headline of 2 to 120 characters.',
  page_summary: 'Give the page a summary of 2 to 300 characters.',
  page_body: 'Keep the body to 5,000 characters.',
  page_images:
    'Choose at most six images, each a media id like med_ followed by 26 letters and digits.',
  page_highlights: 'Give at most eight highlights, one a line, each of 2 to 120 characters.',
  page_steps:
    'Give each step a title of 2 to 80 characters and a text of 2 to 300, at most eight; leave unused rows empty.',
  page_faqs:
    'Give each question 5 to 200 characters and its answer 2 to 1,000, at most 20; leave unused rows empty.',
  page_seo_title: 'Keep the search title to 70 characters.',
  page_seo_description: 'Keep the search description to 160 characters.',
  page_service_archived: 'The service is inactive: activate it before publishing its page.',
  page_missing: 'The page is not written yet: save a draft first.',
  IMAGE_NOT_PUBLIC:
    'An image is not a public catalogue image: upload it here, or use a product’s image id.',
  GROUP_ARCHIVED: 'That group is archived. Choose an active group, or restore it first.',
  // Payment plans (milestone-plans.md §3, §4).
  PLAN_LOCKED:
    'The contract is drawn up or the project is closed, so its payment plan can no longer change.',
  PLAN_INVALID: 'That payment plan does not meet the plan settings. Adjust it and save again.',
  PLAN_TEMPLATE_NOT_FOUND:
    'That plan template is not published any more. Publish it in Platform templates, or choose another.',
  plans_forbidden: 'Your role cannot change payment plans. Ask an admin.',
  RFQ_NOT_OPEN:
    'This RFQ is no longer open: the buyer is ordering it, or it is ordered or closed. The page has been reloaded.',
  // The Settings console (configuration.md §3, §4, C4, C5).
  setting_value: 'That value does not fit this setting. Check it against the limits under the box.',
  setting_valid_from: 'Choose when the new value starts, as a date and time in India time.',
  setting_citation:
    'A statutory value cites the notification or circular it comes from, in 500 characters or fewer.',
  setting_note: 'Keep the note to 500 characters or fewer.',
  setting_forbidden: 'Your role cannot change this setting. Ask an admin for the access it needs.',
  // platform-mode.md §5: opening a partner's business for its owner.
  CONTACT_INVALID: 'That phone number or email is not valid. Check it and try again.',
  setting_state:
    'That value has already been decided: activated, rejected or withdrawn. The page shows it now.',
  SETTING_INVALID: 'That value does not fit this setting. Check it against the limits shown.',
  SETTING_DATE_TOO_SOON:
    'A dated value starts at least five minutes from now. Choose a later start.',
  SETTING_CONFLICT:
    'Another value of this setting already starts at that moment. Choose another start.',
  SECOND_PERSON_REQUIRED:
    'You cannot do this to your own change: this setting needs a second person. Ask another admin who may activate settings.',
  SETTING_IN_FORCE:
    'This value is already in force, so it cannot be withdrawn. Add a new value instead.',
  SETTING_DRAFTS_LIMIT:
    'You already have the most drafts of this setting waiting. Withdraw one on its history page first.',
  settings_unavailable:
    'Settings are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  // The Customise console (adaptability.md §3, A1, A2, A5).
  item_key:
    'Give the definition a key: 2 to 80 lowercase letters, digits and _ . : -, starting with a letter.',
  item_body: 'The definition is not valid JSON, or is longer than 256 KB. Check it and save again.',
  item_note: 'Keep the note to 500 characters or fewer.',
  item_valid_from:
    'Give the date and time this revision starts, in India time, at least five minutes from now.',
  item_citation:
    'Cite the source of this statutory definition (a notification or circular), in 500 characters or fewer.',
  // The configuration console (config-console-screens.md).
  providers_forbidden: 'Only staff who manage providers test a connection.',
  template_scope: 'The state is its two-digit code, like 29; leave it empty for every state.',
  template_language: 'Choose a language this release prints.',
  template_html: 'Write the template: up to 200,000 characters of HTML.',
  item_forbidden:
    'Your role cannot change this kind of definition. Ask an admin for the access it needs.',
  item_state:
    'That draft has already been decided: activated, rejected or withdrawn. The page shows it now.',
  customise_unavailable:
    'Definitions are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  ITEM_INVALID: 'That definition does not fit its kind. The problems are listed below.',
  ITEM_STALE:
    'Another revision was activated or retired since this draft was made. Draft it again over the one in force.',
  ITEM_CONFLICT: 'Someone changed this definition at the same moment. Reload and try again.',
  ITEM_DRAFTS_LIMIT:
    'You already have the most drafts of this definition waiting. Withdraw one on its history page first.',
  ITEM_DEPENDENCY_MISSING:
    'This definition names another one that is not in force. Activate that one first.',
  ITEM_KIND_UNKNOWN:
    'This kind of definition is not in this release, so it cannot change. It is disabled with its reason.',
  ITEM_NOT_STARTED:
    'This revision has not started yet, so it cannot be retired. Draft a new revision instead.',
  ITEM_DATE_TOO_SOON:
    'A dated revision starts at least five minutes from now. Choose a later start.',
  ITEM_DATE_ORDER: 'A new revision starts after the one before it. Choose a later start.',
  // R3-11 ADAPT-1: a custom field an approval policy, automation or enquiry line reads.
  ITEM_IN_USE:
    'An approval policy, automation or enquiry line reads this field. Change or retire that first.',
  // A project's or quick job's stage (adaptability.md §5.1, §5.1.1).
  stage_forbidden: 'Your role can see the stage but not review documents or move templates.',
  // Enquiries and offerings (adaptability.md §5.2, §5.2.1; R3-23).
  ENQUIRY_STATE: 'The enquiry has moved on since the page loaded. Reload it and look again.',
  ENQUIRY_FORBIDDEN: 'Ops cannot take this step on an enquiry.',
  ENQUIRY_VISIT_BY_OPS: 'This line’s visits are booked on an Ops calendar: name the calendar.',
  ENQUIRY_BOOKING_OPEN: 'A booking is open: cancel the enquiry instead (its payment is given up).',
  ENQUIRY_AMOUNT_REFUSED: 'This line sets the booking’s amount itself: leave the amount empty.',
  ENQUIRY_AMOUNT_REQUIRED:
    'Enter the booking’s amount (or the offering has no price for a line booking at its price).',
  ENQUIRY_MONEY_MODE_REFUSED:
    'A property sale takes no money here: booking money belongs to the developer’s RERA account.',
  ENQUIRY_EVENT_PENDING: 'The booking’s event is still to come: close the enquiry once it is over.',
  // R3-11 ENQ-1: a dated booking that takes money starts after the line's free-cancellation hours.
  ENQUIRY_EVENT_TOO_SOON:
    'A booking that takes money is dated beyond the line’s free-cancellation hours; choose a later date.',
  ENQUIRY_EVENT_TOO_FAR: 'Choose an event date within a year from now.',
  ENQUIRY_BOOKING_RELEASING:
    'The booking’s money is being paid to the partner, so it can no longer be cancelled here; a dispute is Finance’s at Payments.',
  ENQUIRY_DOCUMENT_MISSING: 'The offering lacks a document its line asks for.',
  ENQUIRY_LINE_UNAVAILABLE: 'The revision of the line this enquiry was made under no longer reads.',
  VISIT_NOT_STARTED: 'The visit has not started yet; mark it done once it has.',
  NOT_STARTED: 'The visit has not started yet; mark it done once it has.',
  EVENT_DATE_INVALID: 'Choose an event date still to come.',
  PARTNER_HOURS_MISSING: 'The partner has not set its visiting hours, so no visit can be booked.',
  OFFERING_ARCHIVED: 'The offering was already taken down.',
  enquiry_visit_time: 'Choose the visit’s day and time.',
  enquiry_calendar: 'That is not a calendar id (rsc_…).',
  enquiry_move: 'Choose contacted, lost or closed.',
  enquiry_reason: 'Give the reason in 3 to 500 characters.',
  enquiry_event: 'Choose the event’s day and time again.',
  enquiry_amount: 'Enter the amount in rupees, GST included, with at most two decimals.',
  enquiry_forbidden: 'Your role can see enquiries but not act on them.',
  stage_review_note:
    'Say why the document is rejected (3 to 500 characters); the uploader reads it.',
  STAGE_DOCUMENT_REVIEWED: 'That document was reviewed already. The page shows the decision now.',
  STAGE_REPIN_REFUSED:
    'The newest template asks for something a step already taken did not have, or does not offer this path. The work stays on its template.',
  STAGE_CLOSED: 'This work is closed, so its stage no longer changes.',
  STAGE_REQUIREMENT_MISSING:
    'This step waits for what its stage asks: see the stage on the work’s page for what is missing.',
  // Custom fields (adaptability.md §6.1): the definition form, and values on a record.
  field_record: 'Choose the kind of record the field is on.',
  field_name:
    'Give the field a name of 2 to 32 lowercase letters, digits and _, starting with a letter. It cannot change later.',
  field_label: 'Give the field a label of up to 80 characters (and help of up to 300).',
  field_type: 'Choose the type of the field.',
  field_personal:
    'Say whether the field holds personal data: none, direct or sensitive. It is never assumed.',
  field_options:
    'Give the choices one a line, each a label or "value = Label" (values: lowercase letters, digits, _ and -), with no value twice.',
  field_limits:
    'Check the limits: numbers for the smallest and largest, whole lengths up to 4096, the smaller first, and a pattern from the list.',
  field_permissions:
    'Name at least one permission for staff who read it, as in projects:read, separated by commas.',
  field_audience: 'This kind of record has no customer or vendor to show the field to.',
  field_services:
    'Give service codes in lowercase, separated by commas, and only for records that have a service.',
  field_states: 'Give the states in lowercase, separated by commas.',
  field_position:
    'Give the position as a whole number from 0 to 999 (lower comes first), or leave it empty for 500.',
  field_note: 'Keep the note to 500 characters or fewer.',
  CUSTOM_FIELD_LOCKED:
    'These answers can no longer be changed by their customer at this stage; staff can still correct them.',
  CUSTOM_FIELD_INVALID: 'Some values do not fit their fields. The problems are listed.',
  CUSTOM_FIELD_FORBIDDEN: 'Your role cannot change some of these fields.',
  CUSTOM_FIELDS_UNAVAILABLE:
    'Custom fields are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  // Languages (adaptability.md §9, R3-35).
  language_forbidden:
    'Your role cannot change languages or translation packs. Ask an admin for the access it needs.',
  language_waiting:
    'A change of the language list is waiting for a second person. Activate, reject or withdraw it first.',
  language_not_reviewed:
    'A language added here goes live only once its translation pack is marked reviewed and that revision is in force.',
  language_step:
    'That status change is not one the list takes: English is always live, and Hindi and Kannada are never hidden.',
  language_pack_file: 'Choose a pack file: a spreadsheet (.csv) or a pack (.json) of 5 MB or less.',
  language_pack_csv: 'The spreadsheet has problems, listed by line below. Nothing was imported.',
  language_pack_encoding:
    'The file is not UTF-8 text. In Excel, save it as “CSV UTF-8 (Comma delimited)” and import that. Nothing was imported.',
  language_pack_lang: 'That pack is for another language. Import it on that language’s page.',
  language_pack_large:
    'That pack is over 2 MB once built. Split it, or leave out what is not translated.',
  language_pack_invalid:
    'That pack does not fit this release. The problems are listed by key below; nothing was imported.',
  language_pack_waiting:
    'A revision of this pack is waiting for a second person. Activate, reject or withdraw it first.',
  language_pack_none: 'No translation pack is in force for this language yet. Import one first.',
  language_pack_changed:
    'The pack in force changed after you opened the page, so nothing was marked reviewed. Have the translator check the revision now in force, then mark that one.',
  language_reviewer: 'Give the translator’s name who reviewed the pack (up to 120 characters).',
  // Approvals (adaptability.md §6.2, §6.2.1, R3-27).
  approval_note: 'Say why you reject it (up to 500 characters); the one who asked reads it.',
  approval_note_long: 'Keep the note to 500 characters or fewer.',
  approvals_unavailable:
    'Approvals are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  APPROVAL_DECIDED:
    'That step was decided meanwhile, or the request was carried out. The page shows it now.',
  APPROVAL_FLOOR:
    'A coded rule keeps you out of this approval: you created or submitted the record. Someone else decides it.',
  APPROVAL_OWN_REQUEST: 'You asked for this, so someone else approves it, even as a delegate.',
  APPROVAL_PREVIOUS_APPROVER: 'You decided an earlier stage; someone else decides this one.',
  APPROVAL_ALREADY_APPROVED:
    'You (or the person you decide for) approved this stage already; it needs someone else too.',
  APPROVAL_NOT_YOURS:
    'This step is not yours to decide, nor anyone’s you decide for. It may have been escalated or decided since.',
  APPROVAL_OPENED:
    'This needs approval first: it was sent to the approvers and goes ahead once they approve.',
  APPROVAL_PENDING: 'This waits for its approvers; it goes ahead once they approve.',
  delegation_delegate:
    'Give the delegate’s staff user id (usr_…); an admin finds it on the staff page.',
  delegation_self: 'Delegate to someone else.',
  delegation_process: 'Choose one process, or every process.',
  delegation_dates: 'Give an end after the start, both in India time; the start is now or later.',
  delegation_too_long:
    'A delegation ends within 7 days of being made: what you may decide is kept as of now. Make another then.',
  DELEGATION_INVALID:
    'The delegation was refused: it ends within 7 days, starts now or later, and is to someone else.',
  // Configuration packages (adaptability.md §10.1, FG-11).
  cpk_file: 'Choose a package file (.json) of 8 MB or less.',
  cpk_kinds: 'Tick at least one kind to export.',
  cpk_invalid: 'That file is not a configuration package. The problems are listed below.',
  cpk_refused:
    'That package holds what may never travel: a secret, a statutory value or personal data. Nothing was stored.',
  cpk_open: 'This file is already imported and open. Decide that import or discard it first.',
  cpk_closed: 'This import was activated or discarded already.',
  cpk_conflict:
    'This was changed here. Read the difference, tick “Replace the change made here” and accept again.',
  cpk_entry_refused: 'This item cannot be accepted here: its problems are listed beside it.',
  cpk_unchanged: 'This is already in force here; there is nothing to accept.',
  cpk_nothing: 'Accept at least one item first.',
  cpk_requirement:
    'Some items name definitions that are neither in force here nor activated with them. Accept those too, or exclude these.',
  cpk_second_person:
    'This import holds changes a second person activates. Ask another admin who may activate configuration.',
  cpk_forbidden: 'Your role cannot do this to configuration packages.',
  // Rule packs (configuration.md §3, §7, §10 S5).
  pack_file: 'Choose a pack file (.json) of 512 KB or less.',
  pack_forbidden: 'Only Finance imports, decides and reviews rule packs.',
  PACK_INVALID:
    'That file is not a rule pack this console can import. The problems are listed below.',
  PACK_DUPLICATE:
    'This file is already imported. Open that pack, or reject it before importing again.',
  PACK_NOT_DRAFT: 'Decisions change only on a draft pack. Reopen it first.',
  PACK_ROW_BLOCKED:
    'That row cannot be accepted: its value is already on the register, or another value starts at the same moment.',
  PACK_UNDECIDED: 'Decide every row before reviewing the pack.',
  PACK_EMPTY: 'No row is accepted. Reject the pack instead.',
  PACK_CASE_FAILED:
    'A golden case fails with the accepted rows, so the pack was not activated. The cases are listed below.',
  PACK_CONFLICT:
    'The register changed since this pack was reviewed. Reopen it and decide the affected rows again.',
  PACK_STALE:
    'An invoice series row starts on a 1 April that has passed. Reopen the pack, exclude it and review again.',
  PACK_LATE_START:
    'Some rows’ dates have passed, so they start at activation. Tick the box that says so, then activate.',
  PACK_UNCHECKED:
    'No golden case reads one of the settings this pack changes. Import a pack with a case for each.',
  // Automations, webhook endpoints and Ops' tasks (adaptability.md §6.3, R3-29).
  rule_key:
    'Give the rule a key: 2 to 60 lowercase letters, digits and _ . - from a letter. It cannot change later.',
  rule_form: 'The rule is not complete yet. The problems are listed below.',
  endpoint_key:
    'Give the endpoint a key: 2 to 40 lowercase letters, digits, _ and - from a letter. It cannot change later.',
  endpoint_name:
    'Give the endpoint a name of up to 80 characters (and a description of up to 500).',
  endpoint_url:
    'Give the endpoint’s address as https://… with no user name or password, up to 500 characters.',
  webhooks_forbidden: 'Only staff who manage webhooks set secrets, send tests and replay calls.',
  call_pending: 'That call is still being tried. Replay it once it is delivered or dead.',
  task_closed: 'That task is already closed. The queue shows it now.',
  automations_unavailable:
    'Automations are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  ENDPOINT_NOT_IN_FORCE: 'This endpoint is not in force yet. A second person activates it first.',
  WEBHOOK_NO_SECRET: 'This endpoint has no signing secret yet. Set one first.',
  FIELD_NOT_READABLE:
    'The condition reads a custom field you cannot read, so it cannot be dry-run. Ask someone who reads it.',
  AUTOMATIONS_SCOPED:
    'You work in some cities only: automations’ runs, calls and dry runs cover every city, so staff who work in every city read them.',
  // Previews (adaptability.md §10.2, A6; R3-37).
  PREVIEW_REQUIRED:
    'Preview this change first: a money, tax, policy or approval change is activated only after a preview of this exact draft. Use Preview, read what it changes, then activate.',
  PREVIEW_STALE:
    'The preview of this change is more than 24 hours old. Preview it again, then activate.',
  PREVIEW_USED:
    'This preview has already added this rule. Preview the change again to add it another time.',
  PREVIEW_NOT_DRAFT: 'Only a draft is previewed; this one has been decided. The page shows it now.',
  PREVIEW_INVALID: 'That preview cannot be made: name one to twenty drafts, each once.',
  preview_forbidden:
    'Your role cannot preview this: previews need the Customise console, settings need the register and pricing rules the pricing pages.',
  preview_unavailable:
    'Previews are unavailable just now: the platform did not answer. Nothing was changed; try again shortly.',
  // Versions and rollback (adaptability.md §10.3; R3-38).
  VERSION_CURRENT: 'That version is the one in force; there is nothing to roll back to.',
  ROLLBACK_NOTHING:
    'Nothing to draft: what that version held is in force already, or is statutory and changes by a new cited value or a rule pack.',
  ROLLBACK_TOO_FAR:
    'That version is too far back to roll back to in one step; roll back to a later one first.',
  ROLLBACK_START_TOO_SOON: 'Dated drafts start at least five minutes from now.',
  ROLLBACK_CONFLICT:
    'Something here changed at the same moment as the rollback; nothing was drafted. Roll back again.',
  versions_unavailable:
    'Versions are unavailable just now: the platform did not answer. Nothing was drafted; try again shortly.',
  // Ops' order operations (ops-order-operations.md, FS-01).
  NOT_EXCEPTION_OWNER: 'Only its owner does this. Take the exception over first.',
  EXCEPTION_CLOSED: 'This exception is closed already.',
  NEXT_STEP_INVALID: 'Choose the next step.',
  DUE_INVALID: 'Give a due day and time later than now.',
  RESOLUTION_INVALID: 'Choose how it was resolved.',
  EVIDENCE_REQUIRED: 'Say what closed it, in 10 to 1,000 characters.',
  exception_owner: 'Choose who takes it: a staff member’s user id, starting usr_.',
  RETURN_DECIDED: 'This return was decided already, or no longer waits for a decision.',
  REFUND_NOT_FAILED: 'This return’s refund has not failed; there is nothing to ask again.',
  REFUND_UNDER_WAY: 'The refund is already under way.',
  RETURN_OPEN: 'A return or credit of this order is under way; finish it first.',
  ORDER_RETURNED: 'This order already had its return or claim.',
  RETURN_CHANGED: 'The order’s returns changed meanwhile. Look again and retry.',
  RETURN_QUANTITY_INVALID: 'Credit no more than never arrived and is not credited yet.',
  RETURN_LIMIT: 'This order had as many returns and credits as it may.',
  shortfall_lines: 'Give at least one unit that never arrived.',
  TRIP_CHANGED: 'The trip changed since you read it. Look at it again and redo the change.',
  TRIP_UNDER_WAY: 'A stop has left: the trip’s order can no longer change.',
  SEQUENCE_INVALID: 'Give every stop its own place, and each window after the one before.',
  // Takedown orders (intermediary-takedowns.md §4, FG-02).
  takedown_kind: 'Choose the kind of order.',
  takedown_source: 'Say who sent it (2 to 200 characters) and its reference (2 to 100).',
  takedown_received: 'Give the date and time it was received, in India time.',
  takedown_requester: 'Give the name and the email or address the reply goes to.',
  takedown_details: 'Keep what the order says to 2,000 characters.',
  takedown_targets:
    'Give 1 to 25 ids, one per line, each starting rev_, pfi_, prj_, cpi_ or cmg_, none twice.',
  takedown_reply: 'Choose the outcome and give the reply as sent (10 to 4,000 characters).',
  TAKEDOWN_CLOSED: 'This order is closed.',
  TARGET_ALREADY_ACTED: 'That content was already acted on. Refresh the page.',
  TARGET_DUPLICATE: 'That content is already on this order.',
  TAKEDOWN_PENDING:
    'Some content still waits to be removed: remove it before replying that you complied.',
  TAKEDOWN_REMOVED: 'Content was removed, so the reply complies.',
  RECEIVED_IN_FUTURE: 'It cannot have been received later than now.',
  MESSAGES_UNAVAILABLE: 'Messages are unavailable just now; try again shortly.',
};

/** What a 422's first problem says is wrong with a value (settings.ts `problemOf`). */
export const SETTING_PROBLEMS = {
  bounds: 'It is outside the limits under the box.',
  choice: 'Choose one of the values offered.',
  length: 'The text is empty or too long.',
  format: 'The text is not in the format this setting takes.',
  items: 'The list has more items than this setting takes.',
  citation: 'A statutory value names its notification or circular.',
  start: 'This setting starts when it is activated, so it takes no start.',
  scope: 'This setting does not take that scope.',
} as const;

export const GENERIC_ERROR = 'That did not work; try again.';

export const noticeText = (code: string | undefined) =>
  code && code in NOTICES ? NOTICES[code as NoticeCode] : undefined;

export const errorText = (code: string | undefined) =>
  code ? (ERRORS[code] ?? GENERIC_ERROR) : undefined;

/** The API's error code from a failed call, safe for a URL. */
export function errorCode(error: unknown): string {
  const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'failed';
}

/** A path with the given query values; empty ones left out. */
export function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return query ? `${path}?${query}` : path;
}
