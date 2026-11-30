// What Seller Hub says after an action. URLs carry codes, never text, so a crafted link cannot make
// our pages say something we did not write.

export const NOTICES = {
  // Supply chain (supply-chain.md §4).
  brand_claimed: 'Brand claimed. Ops check its trade mark and verify it.',
  // FG-13 (buyer-extras.md DL8, DL9): a brand's letter.
  letter_uploaded: 'Letter uploaded. Ops check it; once verified, your listings show the brand.',
  letter_withdrawn: 'Letter withdrawn. Your listings no longer show it.',
  brand_lines_saved: 'Restricted lines saved. Only your authorised channel buys them now.',
  partner_authorised: 'Authorised. The business can trade your brand in those states now.',
  authorisation_revoked: 'Authorisation revoked. Its carts are checked again at once.',
  b2b_list_saved: 'Price list saved. Your dealers’ carts price at it from now on.',
  preferences_saved: 'Saved. Messages follow your choices from now on.',
  // A device off the list (docs/design/pwa.md §6).
  device_removed: 'Device removed. It gets no more notifications.',
  marketing_on: 'Thanks — your choice will appear in a moment.',
  org_created: 'Your business is set up. Add its details to apply.',
  // Invitations and the person's own contacts (identity.md §4.4, §4.6).
  invitation_accepted: 'Invitation accepted. You now work in this business.',
  invitation_declined: 'Invitation declined. The business that invited you can ask again.',
  contact_added: 'Contact confirmed. Sign in with it from now on.',
  contact_removed: 'Contact removed. It no longer signs you in.',
  application_saved: 'Business details saved. PAN and GSTIN are checked at the source.',
  application_submitted: 'Application sent for review. Our decision shows here.',
  payout_opened: 'Payout account sent to the bank for checks.',
  location_added: 'Pickup address added. Its city is where its offers deliver.',
  location_saved: 'Pickup address saved.',
  location_closed: 'Pickup address closed. Its offers are off sale until it reopens.',
  location_reopened: 'Pickup address reopened. Its offers are back on sale.',
  category_requested: 'Asked. Our decision shows here.',
  category_withdrawn: 'Withdrawn. Ask again whenever you like.',
  offer_saved: 'Offer saved.',
  // Samples (samples.md §4).
  sample_saved:
    'Samples saved. Buyers see “Order a sample” on the product page while you have some.',
  offer_unchanged: 'Nothing changed: the offer already had these terms.',
  offer_stock_stale:
    'Saved, but not the units on hand: stock changed after you opened this page. Count again and save.',
  // The manual stock correction path (offers.md §3.1, TD-08c).
  stock_received: 'Received units added to on hand. The movement below keeps your reason.',
  stock_damaged: 'Damaged or lost units taken off on hand. The movement below keeps your reason.',
  stock_counted: 'Count recorded. Buyers see the stock as counted today.',
  stock_confirmed: 'Count confirmed. Buyers see the stock as counted today.',
  // Branch transfers (branch-transfers.md §6, TD-21).
  transfer_sent:
    'Sent. The units are off this address’s stock and on the way; receive them when they arrive.',
  transfer_received:
    'Received. The whole units are on the destination’s stock; the rest stay on the transfer’s record.',
  transfer_cancelled: 'Cancelled. The units are back on the sending address’s stock.',
  transfer_reversed:
    'Reversed. The units received left the destination and every unit sent is back where it left.',
  // Restock suggestions' draft purchases (restock-suggestions.md §6, TD-22).
  restock_started:
    'Draft started. Nothing is ordered: change it below, order from your supplier, then mark it placed.',
  restock_saved: 'Draft saved.',
  restock_placed: 'Marked as placed. Its units count as coming until you close it.',
  restock_closed: 'Closed. Record the goods under Offers and stock if you have not yet.',
  restock_discarded: 'Draft discarded.',
  // Product proposals (marketplace-operations.md §3, M4).
  proposal_sent: 'Proposed. Our catalogue team looks at it; the answer shows here.',
  proposal_withdrawn: 'Proposal withdrawn. Propose it again whenever you like.',
  // Orders (seller-hub.md §9 Q9; marketplace-orders.md §4).
  order_accepted: 'Accepted. The buyer is told, and the carrier collects on the pickup day.',
  order_accepted_own: 'Accepted with your delivery date. The buyer is told.',
  order_accepted_pickup: 'Accepted. The buyer is told; mark it ready for pickup once packed.',
  order_declined: 'Declined. The buyer is refunded in full and the stock is back on sale.',
  order_cancelled: 'Cancelled. The buyer is refunded and the stock is back on sale.',
  // The buyer's purchase order (purchasing.md P17, TD-06).
  purchase_order_acknowledged: 'Acknowledged. The buyer sees that you have read these terms.',
  order_invoiced: 'Tax invoice issued for this order.',
  order_dispatched: 'Marked as dispatched. The buyer is told it is on its way.',
  order_dispatched_eway:
    'Marked as dispatched with the e-way bill we generated. Its number is below and on the packing slip; the driver carries it.',
  order_delivered: 'Delivered with your proof. The return window starts now.',
  return_received: 'Marked as received back. The buyer’s refund goes ahead.',
  return_replaced: 'Replacement delivered. The order shows when you are paid.',
  // Warranty claims on the seller's goods (warranties.md §3, W6).
  claim_accepted:
    'Accepted. The customer is told; the goods are collected and replaced from the same listing.',
  claim_declined: 'Declined. The customer is told your reason; our team may review it.',
  warranty_received: 'Marked as back with you. The replacement goes out from your listing’s stock.',
  warranty_replaced: 'Replacement delivered. The claim is resolved; your payout is unchanged.',
  // The driver's pickup code (pickup-otp.md).
  pickup_confirmed: 'Handed over against the driver’s code. The order is on its way.',
  pickup_code_sent: 'The carrier is sending the driver a new pickup code. Ask the driver for it.',
  // Store pickup at the counter (trade-extras.md E4).
  order_ready_for_pickup:
    'Ready for pickup. The buyer is sent a pickup code; hand the goods over only against it.',
  counter_picked_up: 'Collected by the buyer against their code. The order is delivered.',
  // TD-19 (handover.md P5): a pickup that did not happen, with our team.
  pickup_failed_reported:
    'Reported. Our team tells the buyer and arranges the pickup again; the goods wait with you.',
  // TD-24 (shared-transport.md S2): the supplier's own choice to share vehicles.
  shared_transport_saved: 'Saved. New buyers’ orders follow your choice from now on.',
  // TD-30 (buyer-transport.md T2, T14): the supplier's transport options, a buyer's ask.
  transport_card_saved: 'Saved. Buyers’ new orders are offered these ways from now on.',
  transport_change_agreed:
    'Agreed. The order now comes the new way; the freight paid is unchanged.',
  transport_change_declined: 'Declined. The order comes as the buyer first chose.',
  // TD-28 (price-levels.md §6): a seller's own price ladders.
  price_level_saved: 'Ladder saved. Carts price at it from now on; placed orders keep their price.',
  price_level_deleted: 'Ladder deleted. Carts are at your offer prices for it from now on.',
  // RFQs (rfqs.md R3, R4).
  bid_sent: 'Bid sent. The buyer sees your prices and dates; change them while the RFQ is open.',
  bid_withdrawn: 'Bid withdrawn. Bid again whenever you like while the RFQ is open.',
  // The counter (seller-pos.md §4).
  pos_settings_saved: 'Counter settings saved. A new prefix starts with the next block of numbers.',
  pos_device_registered: 'Tablet registered. Open the counter on it from the link below.',
  pos_device_retired: 'Tablet retired. Its unused numbers are voided and reported as cancelled.',
  pos_block_closed: 'Block closed. Its unused numbers are voided and reported as cancelled.',
  pos_returned: 'Return recorded against a credit note in your series.',
  pos_credit_settled: 'Credit settled. The bill is off your book.',
  // API keys, webhooks and Tally (seller-api.md §4).
  key_revoked: 'Key revoked. Calls with it stop within a minute.',
  webhook_tested: 'Test sent. It shows below within a few seconds.',
  webhook_disabled: 'Endpoint turned off. Nothing more is sent to it until you turn it on.',
  webhook_enabled: 'Endpoint turned on.',
  webhook_deleted: 'Endpoint deleted with its deliveries.',
  webhook_replayed: 'Sent again with the same event id. It shows below within a few seconds.',
  tally_saved: 'Tally settings saved. The next export uses these ledger names.',
  // The seller's own promotions (seller-promotions.md §6).
  promotion_created: 'Promotion saved as a draft. Start it when you are ready.',
  promotion_activate: 'Promotion started. Buyers see the lower price in their cart.',
  promotion_pause: 'Promotion paused. Carts stop getting it at once.',
  promotion_resume: 'Promotion running again.',
  promotion_end: 'Promotion ended. Its code is free for a new one.',
  promotion_saved: 'Promotion saved.',
  // Sponsored ads (sponsored-placement.md §3).
  campaign_created: 'Campaign saved as a draft. Send it for review when it is ready.',
  campaign_submit: 'Sent for review. Our team checks it, usually within a working day.',
  campaign_pause: 'Campaign paused. Its ads stop within a minute.',
  campaign_resume: 'Campaign running again.',
  campaign_end: 'Campaign ended. Clicks already counted stay on this month’s invoice.',
  campaign_saved: 'Campaign saved.',
  // Fulfilment (supplier-fulfilment.md F5, F6).
  order_packed: 'Marked as packed.',
  order_delayed:
    'Delay reported. The buyer is told the new date, and our team confirms it with them.',
  attempt_reported:
    'Failed attempt reported. The buyer is told, and our team arranges the delivery again.',
  extra_proposed: 'Asked. Nothing is owed for it unless the buyer approves.',
  extra_withdrawn: 'Extra charge withdrawn.',
  // Sending in parts (goods-receiving.md R1, R2).
  part_sent: 'Part sent. The buyer receives it on its own.',
  // Test certificates (material-proof.md P1–P4).
  certificate_attached: 'Certificate attached. The buyer sees it and checks it against the goods.',
  certificate_withdrawn: 'Certificate withdrawn. It stays on the order, marked as withdrawn.',
  // The written authority and the turnover band (seller-invoicing.md, FG-06).
  authority_accepted:
    'Authority accepted. We issue your tax invoices in your name from now on, while it is in force.',
  authority_revoked:
    'Authority withdrawn. Invoices already issued stand; orders wait to be invoiced until you accept it again.',
  band_declared: 'Turnover saved. Your invoices to registered businesses follow it from now on.',
  // A price increase after invoicing (gst-documents.md §3, FG-05).
  debit_proposed:
    'Price increase sent. The buyer pays it into the order, then the debit note is issued against your invoice.',
  debit_withdrawn: 'Price increase withdrawn.',
  part_delivered: 'Part marked as delivered. The order is delivered with its last part.',
  rest_closed: 'The rest is closed. Our team agrees the shortfall with the buyer.',
  // Returns and credits (returns.md R3, R6; plan TD-11).
  return_accepted: 'Return agreed. The pickup is booked, or the credit refunded.',
  return_refused: 'Return refused. Our team decides with the buyer.',
  return_inspected: 'Inspection saved. The refund goes ahead.',
  // Your own invoices against the buyer's purchase order (invoice-matching.md M6).
  invoice_recorded:
    'Saved as a draft. Confirm it once every figure is checked; until then it counts for nothing.',
  invoice_confirmed: 'Confirmed. The buyer’s match counts it now.',
  invoice_withdrawn: 'Withdrawn. Record it again if it needs correcting.',
  return_objected: 'Objection sent. The refund waits for our team.',
  // Performance corrections (supplier-statements.md S10).
  correction_asked:
    'Asked. Our team decides; until then the order still counts and is marked as disputed.',
} as const;

/** Errors by code: the APIs' own codes a seller can meet, and the app's. */
export const ERRORS: Record<string, string> = {
  // Statements, performance and distribution (supplier-statements.md §4).
  STATEMENTS_OFF: 'Statements are not switched on for your business yet; ask our team.',
  PERFORMANCE_OFF: 'Performance figures are not switched on for your business yet; ask our team.',
  DISTRIBUTION_OFF: 'These figures are not switched on for your business yet; ask our team.',
  CORRECTION_EXISTS: 'You already asked for this order to be left out of this figure.',
  CORRECTIONS_FULL: 'Too many corrections are waiting for our team; wait for a decision first.',
  NOT_IN_WINDOW: 'That order is older than the days these figures cover.',
  correction_reason: 'Say why, in a sentence (3 to 500 characters).',
  CHANNEL_REQUIRED: 'Keep at least one channel for orders, payments and work.',
  CONSENT_MISSING: 'Agree to offers and news first.',
  CATEGORY_LOCKED: 'Sign-in codes and security alerts cannot be switched off.',
  form: 'Something on the form was missing; try again.',
  // The written authority (seller-invoicing.md, FG-06).
  INVOICING_AUTHORITY_MISSING:
    'We cannot issue your tax invoice without your written authority: accept it under Business › Invoicing, then try again.',
  INVOICING_AUTHORITY_VERSION:
    'The authority changed while you read it. Read the version shown now and accept that.',
  INVOICING_AUTHORITY_NOT_GIVEN: 'There is no authority in force to withdraw.',
  EINVOICING_BAND_LOWER:
    'Your turnover band only goes up: it is the highest in any year since 2017-18. Write to us to correct a mistake.',
  EINVOICING_NOT_SELLER: 'Only a seller declares its turnover here.',
  // Applications started on WhatsApp (whatsapp-onboarding.md §6.3).
  DRAFT_LINK_INVALID:
    'This link has expired or was replaced. Send SELLER on WhatsApp to get a new one.',
  DRAFT_CLAIMED: 'Someone else opened this link first. Send SELLER on WhatsApp for a new one.',
  DRAFT_NOT_FOUND: 'That WhatsApp application is no longer open; fill in the form instead.',
  DRAFT_KIND_MISMATCH: 'That WhatsApp application is not for a seller business.',
  draft_kind:
    'This link is for another kind of application; open it in the app it names on WhatsApp.',
  // Samples (samples.md S1).
  sample_price: 'A sample costs from ₹0.01 to the most shown beside its price, before GST.',
  sample_stock: 'Samples on hand is a whole number, 0 to 1,00,000.',
  SAMPLE_PRICE_INVALID: 'A sample costs from ₹0.01 to the most shown beside its price, before GST.',
  SAMPLE_STOCK_INVALID: 'Samples on hand is a whole number, 0 to 1,00,000.',
  reason: 'Say why, in a few words (3 to 500 characters).',
  // Fulfilment (supplier-fulfilment.md F5, F6).
  delay_date: 'Choose a day after the one you promised.',
  DATE_INVALID: 'That date is not allowed. Choose a later day, within 60 days.',
  extra_amount: 'Enter the extra charge in rupees, more than nothing.',
  EXTRA_INVALID: 'That is more than an extra charge may be. Call seller support for a larger one.',
  EXTRA_LIMIT: 'This order has had all the extra charges it may have.',
  EXTRA_DECIDED: 'The buyer has already decided that charge, or you withdrew it.',
  promised_date: 'Choose a delivery date from today to 60 days ahead.',
  eway_bill:
    'An e-way bill number is 12 digits. Or leave it blank and give your vehicle number: we generate the e-way bill for you.',
  vehicle: 'Enter the vehicle number as on its registration, like KA01AB1234.',
  proof_photos: 'Add 1 to 10 photos of the goods at the site, and wait for them to upload.',
  received_by: 'Enter the name of whoever received the goods.',
  // TD-19 (handover.md P4, P5, V8, H3).
  collector: 'Enter the name of whoever collects, 2 to 120 characters.',
  collector_id: 'Choose the document shown and enter only its last four letters or digits.',
  pickup_failed: 'Say what happened, in 3 to 500 characters.',
  // TD-24 (shared-transport.md S2).
  OPT_IN_CHANGED: 'Shared transport was changed meanwhile; check it and save again.',
  // TD-30 (buyer-transport.md T2, T13, T14).
  CARD_CHANGED: 'Your transport options were changed meanwhile; check them and save again.',
  CARD_INVALID:
    'Check your transport options: each way you tick needs a price for at least one distance, and the window must open before it closes.',
  TRANSPORT_CHANGE_DECIDED: 'This ask was already answered or withdrawn.',
  VEHICLE_NOT_CHOSEN:
    'The buyer chose another vehicle for this order: send that one, or ask the buyer to request a change.',
  VEHICLE_UNSUITABLE:
    'That vehicle cannot carry this load to the site. Send another vehicle, or less in a part.',
  VEHICLE_REVIEW_REQUIRED:
    'Some facts are missing or the load needs care: check them, then tick that you checked the vehicle.',
  VEHICLE_INVALID: 'Choose the vehicle you send.',
  COLLECTOR_NOT_AUTHORIZED:
    'This is not the collector the buyer named: their document does not match. Do not hand the goods over.',
  COLLECTOR_INVALID: 'Enter who collects and the document they show.',
  ID_INVALID: 'Enter only the last four letters or digits of the document.',
  PICKUP_NOT_BOOKED: 'The buyer has not booked a pickup slot or named who collects yet.',
  SIGNATURE_REQUIRED: 'This buyer asks for the receiver’s signature: upload a photo of it.',
  SIGNATURE_INVALID: 'Upload the receiver’s signature here yourself.',
  WHERE_INVALID: 'The position could not be read.',
  pickup_code: 'Enter the 6 digits the driver shows you.',
  PICKUP_CODE_INVALID:
    'That is not the driver’s pickup code. Check it with the driver; do not hand the goods over until it is right.',
  PICKUP_CODE_EXPIRED: 'That pickup code has expired. Ask for a new one for the driver.',
  PICKUP_CODE_LOCKED: 'Too many wrong codes. Ask for a new one for the driver.',
  PICKUP_CODE_LIMIT: 'No new codes are left for this pickup; call seller support.',
  PICKUP_ALREADY_CONFIRMED: 'This pickup was already handed over against its code.',
  PICKUP_CODE_NOT_REQUIRED: 'This pickup is not handed over against a code.',
  counter_code: 'Enter the 6 digits the buyer shows you.',
  // own-delivery.md D2–D4 (FG-14): the buyer's delivery code on the seller's own delivery.
  delivery_code: 'The buyer’s delivery code is 6 digits.',
  DELIVERY_CODE_REQUIRED:
    'This buyer asks for their delivery code: ask the site for it before handing the goods over.',
  DELIVERY_CODE_INVALID:
    'That is not the buyer’s delivery code. Check it with the site; do not hand the goods over until it is right.',
  DELIVERY_CODE_LOCKED: 'Too many wrong codes. The buyer asks for a new one on their order.',
  counter_code_invalid:
    'That is not the buyer’s pickup code. Check it with the buyer; do not hand the goods over until it is right.',
  counter_code_locked:
    'Too many wrong codes: this code is locked. The buyer can get a new one from their order.',
  PICKUP_CODE_NOT_ISSUED: 'Mark the order ready first: the buyer is then sent a pickup code.',
  NOT_A_PICKUP: 'This order is delivered, not collected from your store.',
  PICKUP_UNAVAILABLE: 'Store pickup is unavailable for a moment; try again shortly.',
  ACCEPT_WINDOW_CLOSED: 'The time to accept has passed; the order was cancelled and refunded.',
  STOCK_SHORT:
    'Your stock for this order had gone by the time its payment arrived, so it is being cancelled and refunded. Check your stock counts.',
  ORDER_INVALID_STATE: 'That step is not open for this order any more; it has moved on.',
  ORDER_DISPATCHED: 'It has already left you; it can no longer be cancelled.',
  EWAY_BILL_REQUIRED: 'Above ₹50,000 the goods need an e-way bill number before they travel.',
  VEHICLE_REQUIRED:
    'Above ₹50,000 the goods need an e-way bill. Give its 12-digit number, or the vehicle number (yours, or the buyer’s at a store pickup) and we generate it for you.',
  GST_SERVICES_UNAVAILABLE:
    'We could not generate the e-way bill just now, so the order is not dispatched yet. Try again in a minute: the same bill comes back, never a second one.',
  PICKUP_CONTACT_MISSING:
    'The pickup address has no contact for the carrier; add one on Pickup addresses.',
  LOGISTICS_UNAVAILABLE: 'The carrier could not be booked just now; try accepting again shortly.',
  pickup_contact:
    'Give both the name and a 10-digit mobile of who hands goods to the carrier, or leave both empty.',
  contact: 'Enter your email address or mobile number.',
  code: 'Enter the 6-digit code.',
  name: 'Enter the business name.',
  // platform-mode.md §2: a company deployment opens sellers' businesses itself.
  SIGNUP_CLOSED: 'Businesses are opened here by invitation: ask the company for one.',
  price: 'Enter the price in rupees, with at most two decimals.',
  mrp: 'Enter the MRP in rupees, or leave it empty.',
  unit: 'Choose what one unit is.',
  stock: 'Enter the units on hand as a whole number, or leave it empty if you do not track stock.',
  leadDays: 'Enter the days to dispatch, 0 to 60.',
  minQuantity: 'Enter the least a buyer may order, 1 or more.',
  maxQuantity: 'Enter the most a buyer may order, not below the least; or leave it empty.',
  lowStockAt: 'A low-stock level is a whole number, and needs stock to be tracked.',
  owners_only: 'Only the business’s owners change this. Ask an owner to do it.',
  // The manual stock correction path (offers.md §3.1, TD-08c).
  adjust_kind: 'Choose what happened: received, damaged or lost, or counted.',
  adjust_quantity:
    'Enter the units as a whole number: 1 or more received or damaged, or 0 or more counted.',
  count_stale:
    'Your count was kept on record but not applied: the stock changed after this page opened (a sale, a return or a newer count). Check the units on hand now and count again.',
  ADJUSTMENT_INVALID:
    'Check the change: 1 or more units received or damaged, 0 or more counted, and a reason of 3 to 500 characters.',
  STOCK_UNTRACKED:
    'This offer does not track stock. Enter its units on hand under Price and stock first.',
  STOCK_BELOW_RESERVED:
    'That would leave fewer units on hand than checkouts and orders are holding. Held units are still yours to ship: count them in, or wait until those orders are dispatched or released.',
  IDEMPOTENCY_KEY_REUSED:
    'That form was already sent with other figures. Use the fresh form on this page instead.',
  // The seller's own promotions (seller-promotions.md §6).
  PROMOTION_INVALID:
    'Check the promotion: a coupon needs a code of 4 to 20 letters and digits, the end comes after the start, and it covers only your own offers.',
  PROMOTION_FROZEN:
    'A running promotion keeps its terms; you can rename it, extend its end or raise its budget.',
  PROMOTION_ENDED: 'An ended promotion does not change.',
  COUPON_CODE_TAKEN: 'Another running coupon has that code; choose another.',
  STALE: 'This changed since you opened it; refresh the page and try again.',
  // Sponsored ads (sponsored-placement.md §3, A3).
  AD_CAMPAIGN_INVALID:
    'Check the campaign: your own offers, a keyword or category to bid on, bids from ₹2 to ₹1,000 and a daily budget of at least the highest bid.',
  AD_CAMPAIGN_FROZEN:
    'An approved campaign keeps its offers and keywords; change its name, budget, bids or last day.',
  AD_CAMPAIGN_LIMIT: 'You have 50 campaigns that have not ended; end one first.',
  AD_CAMPAIGN_ENDED: 'An ended campaign does not change.',
  // A product proposal's form (marketplace-operations.md §2).
  brand: 'Enter the brand as on the box, at most 100 characters.',
  model: 'Enter the model or product name as on the box, at most 100 characters.',
  title: 'Keep the name for the catalogue to 2 to 200 characters, or leave it empty.',
  hsn: 'An HSN code is 4, 6 or 8 digits; or leave it empty.',
  gtin: 'A barcode (GTIN) is 8 to 14 digits; or leave it empty.',
  note: 'Keep the note to 500 characters.',
  // FG-04: goods under a BIS Quality Control Order (cement, steel bars, wires, plywood, LED lights).
  bis: 'A BIS number is the ISI licence (CM/L- and digits) or the CRS registration (R- and digits), as on the certificate.',
  bis_date: 'Give the day the BIS licence or registration runs until, with its number.',
  PROPOSAL_BIS:
    'Goods in this category need the BIS mark: give the BIS licence or registration number and the day it runs until, as on the certificate.',
  PROPOSAL_EXISTS: 'You have already proposed this brand and model; we are looking at it.',
  OFFER_TAKEN_DOWN:
    'Our team took this item down from your shop, so it cannot be listed again from another location. Write to us.',
  proposal_not_seller: 'Only a seller business proposes products; switch to yours and try again.',
  proposal_decided: 'We decided on this proposal meanwhile; refresh to see our answer.',
  proposal_gone: 'That proposal is not yours, or is gone. Refresh the page.',
  proposal_photos: 'Too many photos: the form says how many a proposal takes.',
  proposal_photo_not_yours:
    'A photo is not one you added for this product, or has expired. Remove it, add it again and propose again.',
  photos_uploading: 'A photo is still uploading. Wait until it is done, then propose again.',
  // A suggestion of the product's details from a brochure or photos (listing-extraction.md §4).
  brochure_type: 'Use the maker’s brochure as a PDF of up to 10 MB.',
  // Your own invoices (invoice-matching.md M6, M9).
  invoice_type: 'Use the invoice as a PDF or a photo (JPEG, PNG or WebP) of up to 10 MB.',
  certificate_type: 'Use the certificate as a PDF or a photo (JPEG, PNG or WebP) of up to 15 MB.',
  // Test certificates (material-proof.md §4).
  certificate_fields:
    'Fill in the lines it covers, the issuer, the number and the batch; the issue date cannot be later than today.',
  // A price increase after invoicing (gst-documents.md §3, FG-05).
  debit_reason: 'Say why the price went up, in 3 to 200 characters.',
  debit_amount: 'Give the further value before GST, in rupees, on at least one line.',
  DEBIT_NOTE_INVALID:
    'These lines cannot be raised: each is a line of this order, once, without a cess or other levy.',
  DEBIT_NOTE_OPEN: 'This order already has a price increase waiting; withdraw it first.',
  DEBIT_NOTE_INVALID_STATE: 'The buyer is already paying it, or it has ended.',
  DEBIT_NOTE_PENDING: 'A price increase on this order is being paid or invoiced.',
  CERTIFICATE_INVALID:
    'Check the certificate: its lines are the order’s, its batch has letters or digits, its date is not in the future.',
  CERTIFICATE_FILE_INVALID:
    'Upload the certificate’s file again: one file is one certificate, uploaded by your business.',
  CERTIFICATE_LIMIT:
    'This order carries as many certificates as allowed; withdraw a wrong one first.',
  CERTIFICATE_CHECKED: 'The buyer has checked this certificate, so it stays as it was checked.',
  CERTIFICATE_WITHDRAWN: 'This certificate was withdrawn already.',
  CERTIFICATE_REQUIRED:
    'These goods need a test certificate before they leave: attach one for each line under Test certificates.',
  MATERIAL_PROOF_OFF: 'Test certificates are switched off for now.',
  invoice_form:
    'Check the invoice’s number, date, the lines billed and the total, then save again.',
  invoice_check: 'Tick that you checked every figure against the invoice before confirming it.',
  DOCUMENT_EXISTS: 'An invoice with this number is already on the order.',
  DOCUMENT_TOTAL: 'The lines, freight and round-off do not add up to the total. Check them.',
  DOCUMENT_INVALID:
    'The invoice does not fit this order: check its lines, date and the invoice it credits.',
  DOCUMENT_CHANGED: 'The invoice changed meanwhile. Refresh and try again.',
  DOCUMENT_NOT_DRAFT: 'Only a draft is confirmed.',
  DOCUMENT_WITHDRAWN: 'This invoice was withdrawn already.',
  DOCUMENT_CREDITED: 'A credit note against this invoice stands; withdraw it first.',
  SELF_CONFIRM: 'The buyer asks for someone other than who recorded it to confirm this invoice.',
  invoice_file: 'That file is not one you uploaded for an invoice. Upload it again.',
  EXTRACTION_UNKNOWN:
    'That reading was used already or is too old. Read the invoice again, or type it in.',
  NO_SOURCE: 'Add the brochure or at least one photo (up to 6).',
  CATEGORY_NOT_LEAF: 'Choose the most specific category: products live in those.',
  CATEGORY_UNKNOWN: 'That category is not in the catalogue.',
  PHOTO_NOT_READY: 'A photo is still being processed. Try again in a moment.',
  PHOTO_NOT_YOURS:
    'A photo is not one you added for this product, or has expired. Remove it and add it again.',
  BROCHURE_NOT_YOURS: 'The brochure is not one you added, or has expired. Add it again.',
  PROPOSAL_ATTRIBUTES:
    'A detail does not fit the category: choose among the options, and give numbers as numbers.',
  AI_CALL_UNKNOWN:
    'That suggestion has been used or is more than a day old. Ask for a new one, or propose without it.',
  attributes: 'Check the details: give numbers as numbers and choose yes or no.',
  ORG_CHANGED: 'You switched business in another tab; reload this page first.',
  UNAUTHENTICATED: 'Your session has ended; sign in again.',
  IDENTITY_UNAVAILABLE: 'Sign-in is unavailable for a moment; try again shortly.',
  UPLOAD_INVALID: 'Each line of the file may appear once, with 1 to 500 rows.',
  SYNC_FILE_INVALID:
    'The file could not be read; download the template again and copy your rows in.',
  // Invitations and the person's own contacts (identity.md §4.4, §4.6).
  invitation_gone: 'That invitation was withdrawn or has lapsed.',
  ALREADY_MEMBER: 'You are already in that business; choose it below.',
  STEP_UP_REQUIRED:
    'Confirm it is you first: we send a code to your current contact, which works for ten minutes.',
  IDENTITY_IN_USE: 'That phone or email already signs someone in; use another.',
  LAST_IDENTITY: 'Keep at least one phone or email to sign in with.',
  CONTACT_INVALID: 'That phone or email is not valid; check it.',
  contact_value: 'Enter the new mobile number or email address.',
  OTP_RATE_LIMITED: 'Too many codes requested. Try again shortly.',
  ADULT_DECLARATION_REQUIRED:
    'This service is for adults. Tick “I am 18 or over” and enter your code again to create your account.',
  OTP_INVALID: 'That code is not right. Check it and try again.',
  OTP_EXPIRED: 'That code has expired. Ask for a new one.',
  OTP_LOCKED: 'Too many wrong codes. Ask for a new one.',
  OTP_DELIVERY_FAILED: 'We could not send a code just now; try again.',
  RATE_LIMITED: 'Too many tries at once; wait a minute and try again.',
  PAN_INVALID: 'That PAN could not be verified.',
  GSTIN_NOT_ACTIVE: 'That GSTIN is not active on the GST portal.',
  APPLICATION_INVALID:
    'Check the PAN and GSTIN: the GSTIN must be issued on this PAN, and the address in its state.',
  APPLICATION_INCOMPLETE:
    'Complete the business details first: PAN, GSTIN, registered address and, where asked, your customer-care phone or email.',
  PARTY_LOCKED: 'Your details are with us for review; write to us to change them.',
  PARTY_KIND_MISMATCH: 'This business applied as a vendor; sellers apply from a seller business.',
  NETWORK_KIND_INVALID: 'Only seller businesses apply here.',
  PROVIDER_UNAVAILABLE: 'Verification is unavailable just now; try again shortly.',
  PAYOUT_NOT_READY: 'The payout account opens once you are verified.',
  PAYOUT_EXISTS: 'Your payout account is already open; write to support to change it.',
  SUBMERCHANT_EXISTS: 'Our payment partner holds other details for you; write to support.',
  PAYMENTS_UNAVAILABLE: 'Payments are unavailable just now; try again shortly.',
  NOT_A_SELLER: 'Save your business details first; then this opens.',
  LOCATION_CODE_TAKEN: 'You already have an address with that code; choose another.',
  LOCATION_INVALID: 'A code is 1 to 20 letters, digits or hyphens; a PIN code is 6 digits.',
  LOCATION_NOT_FOUND: 'That address is not yours, or is gone. Refresh the page.',
  LOCATION_CLOSED: 'That pickup address is closed; reopen it first.',
  STATE_UNKNOWN: 'Choose the state of the address.',
  CATEGORY_NOT_FOUND: 'That category is not in the catalogue.',
  CATEGORY_ARCHIVED: 'That category is not open for sale.',
  OFFER_INVALID:
    'Check the offer: the price with GST may not be above the MRP, and the maximum not below the minimum.',
  OFFER_CONFLICT: 'This offer was just saved elsewhere; try again.',
  VARIANT_NOT_FOUND: 'That product is no longer in the catalogue.',
  INVALID_TRANSITION: 'That step is not possible now; refresh the page.',
  PURCHASE_ORDER_CHANGED:
    'The buyer has amended the purchase order since. Read the revision shown now, then acknowledge it.',
  CONFLICT: 'Something changed meanwhile; refresh and try again.',
  NOT_FOUND: 'That is no longer available to you.',
  FORBIDDEN: 'Your role cannot do that here.',
  VALIDATION_FAILED: 'Something on the form is not right; check it and try again.',
  // RFQs (rfqs.md R3, R4).
  bid_lines: 'Some items of the bid cannot stand; each says why below.',
  bid_empty: 'Choose one of your offers for at least one item; leave the rest empty.',
  bid_validity: 'Keep the bid open from now to at most 60 days ahead.',
  bid_note: 'Keep the note to 1,000 characters.',
  BID_INVALID: 'Keep the bid open for up to 60 days from now, and bid on at least one item.',
  RFQ_NOT_OPEN: 'This RFQ is not taking bids any more.',
  SELLER_INELIGIBLE: 'Your account cannot take orders now, so it cannot bid; see Onboarding.',
  rfq_gone: 'That RFQ is not open to you any more. Refresh the page.',
  // Warranty claims (warranties.md §4, §7, Q4).
  quantity: 'Replace from 1 up to the quantity delivered on that line.',
  REQUEST_STATE: 'This claim has moved on meanwhile; refresh to see where it stands.',
  QUANTITY_INVALID: 'Replace at most the quantity delivered on that line.',
  WARRANTY_RETURN_UNAVAILABLE:
    'This came from a project order: its goods are replaced through our team. Call seller support to arrange it.',
  WARRANTY_RETURN_OPEN:
    'Another replacement on this order is still under way. Finish that one first, or call seller support.',
  REPLACEMENT_UNAVAILABLE:
    'Your listing has no stock for the replacement yet. Add stock, or send one of your own units with proof.',
  RETURN_PHOTOS_INVALID: 'The claim has no photos from the customer; call seller support.',
  PROOF_PHOTOS_INVALID: 'Add your own photos of this delivery, uploaded here.',
  PLATFORM_DELIVERY: 'Our carrier collects and delivers this order; its tracking moves it.',
  // A deposit order whose balance is owed (partial-payments.md D3, TD-16).
  BALANCE_DUE:
    'The buyer paid a deposit and still owes the balance: dispatch once it is paid. The order’s payment panel shows the day.',
  // Sending in parts (goods-receiving.md R1, R2, R9).
  PART_INVALID: 'Check the quantities: each is a whole number, no more than is left to send.',
  PARTS_OFF: 'This order is sent whole.',
  PARTS_LIMIT: 'This order was sent in as many parts as allowed.',
  ORDER_CLOSED: 'The rest of this order was closed; nothing more is sent.',
  DISPATCHED_WHOLE: 'This order left whole; it has no parts.',
  DISPATCHED_IN_PARTS: 'This order was sent in parts: mark each part delivered instead.',
  NOTHING_LEFT: 'Everything was sent; nothing is left to close.',
  SPEC_NOT_APPROVED:
    'The buyer has not approved its sample or specification for this product, or wants another batch.',
  IDEMPOTENCY_KEY_REQUIRED: 'Something went wrong sending this part. Try again.',
  // Insights (seller-analytics.md A6): core-api's own words come first; this when it gave none.
  PERIOD_INVALID: 'Choose whole days, at most 92 of them, ending today at the latest.',
  // Supplier invites (supplier-invites.md §3): the phone list's reader, then core-api's answer.
  phones_none: 'Add at least one mobile number, one per line.',
  phones_too_many: 'Up to 50 numbers at a time; send the rest after.',
  PHONES_INVALID: 'One of the numbers is not an Indian mobile number; check them and try again.',
  // The counter (seller-pos.md §4).
  SETTINGS_INVALID:
    'A prefix is 1 to 3 letters or digits starting with a letter; a UPI id (name@bank) goes with its name; a block holds 10 to 500 numbers.',
  DEVICE_INVALID: 'Name the tablet in 1 to 60 characters.',
  SELLER_NOT_REGISTERED: 'Bills need your GSTIN: finish your business details first.',
  RETURN_INVALID: 'That is more than is left to return on the bill, or more than is on your book.',
  // API keys, webhooks and Tally (seller-api.md §4).
  TOO_MANY_KEYS: 'A business has at most 10 API keys; revoke one first.',
  ALREADY_ROTATED: 'This key was already rotated; rotate the new one.',
  scopes_none: 'Choose at least one thing the key may do.',
  URL_REFUSED: 'Webhooks go only to public https addresses.',
  TOO_MANY_ENDPOINTS: 'A business has at most 5 webhook endpoints.',
  ENDPOINT_DISABLED: 'Turn the endpoint on first.',
  events_none: 'Choose at least one event to send.',
  EXPORT_TOO_LARGE: 'This period has too many vouchers; export a shorter one.',
  FILE_INVALID: 'This file is not a Tally stock summary we can read; export it again as XML.',
  file_missing: 'Choose the stock summary file Tally exported.',
  IMPORT_EXPIRED: 'This preview is over an hour old; upload the file again.',
  // Supply chain (supply-chain.md §4).
  BRAND_TAKEN: 'Another business has claimed this brand. Ops can help if it is yours.',
  // FG-13 (buyer-extras.md DL8): a brand's letter.
  BRAND_ON_PLATFORM:
    'This brand is on the platform itself: ask it to authorise you there instead of uploading a letter.',
  LETTER_EXISTS: 'You already have a letter for this brand. Withdraw it before uploading another.',
  LETTER_LIMIT: 'You have as many letters as allowed. Withdraw one you no longer need.',
  LETTER_OWNER_INVALID: 'Letters are uploaded by verified sellers. Finish your onboarding first.',
  LETTER_INVALID: 'Check the letter’s details and try again.',
  FILE_NOT_FOUND: 'Upload the letter’s file first, then send the form.',
  letter_type: 'Use the letter as a PDF or a photo (JPEG, PNG or WebP) of up to 10 MB.',
  letter_file: 'Upload the letter’s file first, then send the form.',
  letter_brand: 'Name the brand as its products name it: 2 to 80 characters.',
  letter_states: 'Name the states by their letters or GST codes, like “KA, TN” or “29 33”.',
  letter_issued_after_today: 'A letter cannot be issued after today. Check its date.',
  letter_expired: 'This letter has run out. Upload one still in force.',
  letter_too_long:
    'This letter runs longer than allowed after its issue. Check the dates, or ask the brand for a shorter one.',
  letter_until_before_issue: 'The letter runs until a day after it was issued. Check both dates.',
  BRAND_OWNER_INVALID: 'Only a verified seller claims a brand: finish onboarding first.',
  BRAND_NOT_VERIFIED: 'Ops verify the brand first; then you can authorise and restrict.',
  PRODUCT_NOT_OF_BRAND: 'Only the brand’s own products: one of those is another brand’s.',
  PARTNER_NOT_FOUND:
    'No verified business has that GSTIN: distributors are sellers; dealers are sellers or trade accounts.',
  TIER_NOT_ALLOWED: 'Only dealers have a tier; leave it empty for a distributor.',
  ALREADY_AUTHORISED:
    'That business already holds this authorisation; revoke it first to change it.',
  NOT_A_DISTRIBUTOR: 'Only the brand’s authorised distributors keep its B2B prices.',
  PRODUCT_REPEATED: 'Name each product once.',
  B2B_DISCOUNT_TOO_HIGH: 'A B2B discount is at most 90%.',
  states_invalid: 'Name the states by their letters or GST codes, like “KA, TN” or “29 33”.',
  products_invalid: 'Some lines are not a product page with a percentage from 0 to 100.',
  product_unknown: 'One of those product pages does not exist; check its address.',
  tier_invalid: 'A tier is a word of 2 to 32 letters, digits or underscores, like “gold”.',
  percent_invalid: 'A discount is a percentage from 0 to 100.',
  // TD-28 (price-levels.md L1, L9): a seller's price ladders.
  slabs_invalid:
    'Write each slab on its own line as: name, from quantity, from spend in ₹, percent (more than 0, at most 90).',
  PRICE_LEVEL_INVALID:
    'A slab is not right: each needs a name, a quantity from 1, a spend from 0, a percentage within the limit, and no two at the same quantity and spend.',
  PRICE_LEVEL_CHANGED:
    'This ladder was changed meanwhile; read it again below and redo your change.',
  PRICE_LEVELS_LIMIT: 'You have as many ladders as allowed; delete one first.',
  PRICE_LEVELS_OFF: 'Price levels are switched off for now; try again later.',
  PRODUCT_NOT_OFFERED: 'You have no offer of that product; list it first.',
  BRAND_NOT_OFFERED: 'You have no offer of that brand; list one of its products first.',
  // Returns and credits (returns.md R3, R6; plan TD-11).
  NOTE_REQUIRED: 'Say why, in a few words.',
  RETURN_ANSWERED: 'This return was already answered or decided.',
  RETURN_DECIDED: 'Our team decided this return meanwhile.',
  RETURN_INSPECTED: 'This return was already inspected.',
  RETURN_NOT_BACK: 'The goods are not back with you yet.',
  REFUND_UNDER_WAY: 'The refund was already asked for; call our seller support instead.',
  INSPECTION_INVALID:
    'Say how many of each returned item are fit to sell again, no more than came back.',
  NOTHING_TO_INSPECT: 'A credit for goods not delivered has nothing to inspect.',
  NOTHING_TO_COLLECT: 'A credit for goods not delivered has nothing to collect.',
  RETURN_NOT_AUTHORISED: 'Agree to the return first.',
  // Branch transfers (branch-transfers.md §4, TD-21): core-api's codes, then the forms' own.
  TRANSFERS_OFF:
    'Branch transfers are not switched on for your business. Ask seller support to switch them on.',
  TRANSFER_INTER_STATE:
    'Those addresses are in different states. Under GST that is a supply with a tax invoice and e-way bill, not a branch transfer.',
  TRANSFER_DESTINATION_MISSING:
    'List this product at the address you are sending to, with its stock tracked, then send it.',
  TRANSFER_INVALID: 'Send whole units of one product to another of your open addresses.',
  RECEIPT_INVALID: 'Received and damaged add up to at most the units sent.',
  REASON_REQUIRED: 'Say what happened, in 3 to 500 characters.',
  TRANSFER_DONE: 'This transfer was already received, cancelled or reversed. Refresh the page.',
  TRANSFER_REVERSE_CLOSED:
    'Too late to reverse this transfer. Send the units back with a new transfer instead.',
  TRANSFER_SAME_PERSON: 'Someone other than the person who sent it records what arrived.',
  // Restock suggestions (restock-suggestions.md §4, TD-22): core-api's codes, then the forms' own.
  RESTOCK_OFF:
    'Restock suggestions are not switched on for your business. Ask seller support to switch them on.',
  RESTOCK_DRAFT_INVALID:
    'A draft has 1 to 200 products, each once, with whole units of 1 or more. Start a new draft to add a product.',
  RESTOCK_DRAFTS_FULL:
    'You have as many drafts open as your business may. Close or discard one, then start another.',
  restock_many:
    'A draft takes up to 200 products. Untick some and start a second draft for the rest.',
  RESTOCK_DRAFT_DONE: 'This draft was already placed, closed or discarded. Refresh the page.',
  RESTOCK_DRAFT_CHANGED: 'Someone changed this draft since you opened it. Look at it again.',
  restock_untracked:
    'Track a product’s stock (under Price and stock) before drafting a purchase of it.',
  restock_pick: 'Tick at least one product to start a draft.',
  restock_units: 'Enter the units to order as a whole number, 1 or more.',
  restock_empty: 'Keep at least one product, or discard the draft.',
  restock_words: 'A supplier name is at most 120 characters, a reference 60 and a note 500.',
  transfer_untracked:
    'Track stock at both addresses (under Price and stock) to move units between them.',
  transfer_sold:
    'Some of the units received have since been sold or are held for orders at the destination, so the transfer cannot be undone.',
  transfer_short: 'Not that many are free to send: units held for checkouts and orders stay.',
  transfer_offer: 'Choose the product and the address it leaves from.',
  transfer_to: 'Choose the address it goes to.',
  transfer_quantity: 'Enter the units to send as a whole number, 1 or more.',
  transfer_words: 'A reference is at most 60 characters and a note at most 500.',
  receipt_units:
    'Enter whole units received and damaged, 0 or more, together no more than were sent.',
  receipt_reason: 'Say what happened to the units damaged or missing.',
};

export const GENERIC_ERROR = 'That did not work; try again.';

export type NoticeCode = keyof typeof NOTICES;

export const noticeText = (code: string | undefined) =>
  code && code in NOTICES ? NOTICES[code as NoticeCode] : undefined;

export const errorText = (code: string | undefined) =>
  code ? (ERRORS[code] ?? GENERIC_ERROR) : undefined;

/** The API's error code from a failed call, for the URL. */
export function errorCode(error: unknown): string {
  const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'failed';
}
