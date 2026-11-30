// What the customer area says after an action, keyed by the notice code the URL carries.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const notices = defineCatalogue('notices', {
  en: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_asked: 'Asked. The owner confirms or declines; you are then asked for the deposit.',
    rental_cancelled: 'Cancelled. A deposit you paid is refunded in full.',
    rental_claim_accepted: 'Claim accepted. The rest of the deposit is refunded to you.',
    rental_disputed: "Disputed. We look at the owner's photos and yours and decide.",
    // Budgets (purchasing.md §10, TD-14).
    budget_set: 'Budget set. Purchases for its site count against it from now on.',
    budget_revised: 'Budget saved as a new version.',
    budget_closed: 'Budget closed. It counts no purchase any more.',
    overspend_asked: 'Overspend asked for. It waits for a decision.',
    overspend_approved: 'Overspend approved. The budget’s ceiling is raised.',
    overspend_rejected: 'Overspend rejected.',
    overspend_withdrawn: 'Request withdrawn.',
    budget_policy_saved: 'Budget settings saved. They apply to every check from now on.',
    // Purchase orders (purchasing.md §9, TD-06).
    po_amended: 'Saved as a new revision. The supplier is asked to acknowledge it.',
    po_cancelled: 'Purchase order cancelled. What was paid for it is being refunded.',
    // Purchase approvals (purchasing.md §8, TD-05).
    approval_asked: 'Approval asked for. Nothing is held while it waits.',
    approval_approved: 'Purchase approved. A member who places orders can take it now.',
    approval_rejected: 'Purchase rejected.',
    approval_withdrawn: 'Request withdrawn.',
    policy_saved: 'Approval policy saved. It applies to purchases placed from now on.',
    signed: 'You have signed the contract.',
    declined: 'You declined the contract. Nothing has been paid on it.',
    approved: 'Approved. The money is on its way to your contractor.',
    issue_raised: 'Issue raised. The money stays held while we review it with you.',
    change_accepted: 'Change accepted. Sign the new contract version to go on.',
    change_rejected: 'Change rejected. The contract stays as it was.',
    vendor_chosen: 'Contractor chosen. Your contract is being drawn up.',
    quote_accepted: 'Quote accepted. Your contract is being drawn up.',
    consult_booked: 'Video consultation booked. We have sent you the details.',
    cancelled: 'Project cancelled. Anything held is being refunded to you.',
    paid: 'Payment received. We are confirming it.',
    pdf_pending: 'The contract PDF is still being prepared; try again shortly.',
    report_pdf_pending: 'The report PDF is still being prepared; try again shortly.',
    job_cancelled:
      'Booking cancelled. The money held for it is on its way back to the way you paid.',
    job_scheduled:
      'Time booked. We are confirming your professional and will tell you who is coming.',
    job_approved: 'Approved. The money is on its way to the professional.',
    job_issue: 'Issue raised. The money stays held while we look into it.',
    material_added: 'Added to your materials list.',
    material_changed: 'Quantity changed.',
    material_removed: 'Removed from your materials list.',
    order_cancelled:
      'Order cancelled. The money held for it is on its way back to the way you paid.',
    checkout_cancelled:
      'Order cancelled. Nothing was taken, and your items are still in your cart.',
    claim_raised: 'Claim raised. The money stays held while we review it with the seller.',
    order_received:
      'Thank you for confirming. If anything is damaged, report it by the time shown.',
    review_sent: 'Thank you. We check every review before it shows.',
    review_withdrawn: 'Your review is withdrawn. You can write a new one any time.',
    platform_rated: 'Thank you for rating us. Our team reads every comment.',
    ticket_opened: 'Request received. We reply by the time shown below.',
    ticket_message: 'Sent. Our team sees it with the rest of your request.',
    ticket_reopened: 'Sent, and your request is open again with our team.',
    ticket_rated: 'Thank you for rating our help.',
    warranty_documents: 'Saved. Your documents stay with this warranty.',
    // A paper added to a permit of the project (permits.md Q11, TX-02).
    permit_paper_added: 'Added to the permit. Your contractor sees it now.',
    stage_document_uploaded: 'Uploaded. We review it and tell you if anything is wrong with it.',
    enquiry_sent: 'Sent. The partner calls you, and you can book a visit here.',
    enquiry_open: 'You already have an open enquiry about this; here it is.',
    enquiry_visit_booked: 'Visit booked. The partner expects you at the time shown.',
    enquiry_booking_asked: 'Asked. Pay below to book it.',
    enquiry_booked: 'Booked. The partner confirms the details with you.',
    enquiry_cancelled: 'Enquiry cancelled. Any money held is refunded by the rule shown.',
    // Service requests and warranty claims (warranties.md §3, §4).
    request_filed: 'Sent. Follow it here; we tell you as it moves.',
    visit_booked: 'Revisit booked. The professional comes at the time shown.',
    request_confirmed: 'Thank you. The request is resolved.',
    request_reopened: 'Sent back as not fixed. It is open again, with fresh deadlines.',
    request_withdrawn: 'Request withdrawn. You can ask again from the warranty at any time.',
    // AMC plans (amc-plans.md §4).
    amc_cancelled:
      'Your plan is cancelled. Every visit not yet done is refunded to the way you paid; a refund takes a few working days.',
    gallery_shared:
      'Thank you. We may now show photos of this project, never your name or address.',
    gallery_withdrawn:
      'Done. The photos come off our site within a minute and will not be shown again.',
    preferences_saved: 'Saved. Messages follow your choices from now on.',
    // A device off the list (docs/design/pwa.md §6).
    device_removed: 'Device removed. It gets no more notifications.',
    marketing_on: 'Done. We may send you offers and news; stop them here any time.',
    marketing_off: 'Done. We will send you no offers or news.',
    // Signed-in devices (ASVS 3.3.4, pro-team.md T6).
    device_signed_out: 'That device is signed out.',
    others_signed_out: 'Every other device is signed out.',
    // Invitations to a business and the account's contacts (R2-30, R0-05).
    invitation_accepted: 'You have joined the business. You can buy for it from your cart.',
    invitation_declined: 'Invitation declined.',
    contact_added: 'Added. Sign-in codes can go to it from now on.',
    contact_removed: 'Removed. Nothing goes to it any more.',
    analytics_on:
      'Thank you. We count what you search and view in the shop, against your account id only.',
    analytics_off: 'Done. We count nothing of what you do in the shop.',
    // The style quiz (style-quiz.md ST3, ST4, ST7).
    personalisation_on:
      'Done. Your boards and delivered orders now help order collections for your style.',
    personalisation_off: 'Done. Only your quiz answers shape your style now.',
    style_moved: 'Your quiz answers are now with your account.',
    style_deleted: 'Your style profile is deleted. Collections show in their usual order.',
    // The shop's orders (marketplace-orders.md §4).
    return_requested:
      'Return asked for. The carrier collects it from your site; the money stays held meanwhile.',
    return_withdrawn: 'Return withdrawn. The order stays as it was delivered.',
    // FG-05: the buyer declined a seller's price increase.
    debit_note_declined: 'Price increase declined. The order stays at the price you paid.',
    address_saved: 'Address saved.',
    address_removed: 'Address removed.',
    address_default: 'That address is now the one we suggest first.',
    // Trade accounts (trade-accounts.md §4).
    trade_sent:
      'Sent. We check your business with the government’s records within two working days.',
    // Trade points (growth.md G4).
    points_redeemed:
      'Done. Your new coupon is under Your coupons below: apply it in your cart before it ends.',
    // RFQs for bulk quantities (rfqs.md §4).
    rfq_posted:
      'Request sent. Sellers who sell these items see it now; their bids show here as they come.',
    rfq_cancelled: 'Request cancelled. Sellers can no longer bid on it.',
    // BOQs (boq.md §4).
    boq_made:
      'BOQ made. Each row is matched where we could; check the matches, choose for the rest, then add it to your cart.',
    boq_row_saved: 'Row saved.',
    boq_assisted:
      'The AI matched what it could. Its matches are labelled until you confirm them; check each one.',
    boq_carted_some:
      'The matched rows are in your cart, except those listed below. Your cart can still be changed.',
    boq_deleted: 'BOQ deleted. Anything already in your cart stays there.',
    // Trade buying extras (trade-extras.md E1–E4).
    labels_saved: 'Saved. The order is found and totalled by these from now on.',
    order_changed: 'Your order was changed and priced again. Pay the new total below.',
    receipt_pdf_pending: 'The receipt PDF is being made; its link shows here once it is ready.',
    product_requested: 'We have your request. Our team will add the product or tell you why not.',
    statement_pdf_pending: 'The statement PDF is being made; its link shows here once it is ready.',
    reorder_made:
      'Reorder saved. On its day we price it again and tell you; nothing is paid until you check out.',
    reorder_saved: 'Reorder changed.',
    reorder_paused: 'Paused. It is not offered until you resume it.',
    reorder_resumed: 'Resumed. It is offered again on its next day.',
    reorder_ended: 'Reorder ended. Nothing more is offered from it.',
    reorder_carted_some:
      'The reorder is in your cart at today’s prices, except the items named below, which cannot be bought now.',
    // Snags (qc-snags-handover.md §6).
    snag_raised:
      'Snag raised. Your contractor sees it, and its milestone’s money waits until it is resolved.',
    snag_verified: 'Thank you. The snag is closed.',
    // Answers changed after the request (TP-20).
    answers_saved: 'Your answers are saved. The change is listed under them.',
    snag_reopened: 'Sent back to your contractor as not fixed.',
    snag_accepted: 'Accepted in your words. This snag no longer holds the money.',
    snag_withdrawn: 'Snag withdrawn.',
    // Delay terms (delay-terms.md §6).
    transmittal_acknowledged: 'Acknowledged. Your contractor sees that you have the drawings.',
    rfi_answered: 'Answer sent to your contractor.',
    delay_agreed: 'Agreed. The completion date and its delay credit are now in force.',
    delay_declined: 'Declined. Your contractor may propose other terms.',
    holdup_accepted: 'Accepted. These days move the agreed date on.',
    holdup_disputed: 'Disputed. Our team will look at it with both of you.',
    // Data rights (data-rights.md §3).
    export_requested:
      'Confirmed. We are gathering your data; the download shows on this page when it is ready.',
    erasure_scheduled:
      'Confirmed. Your account will be erased on the date shown below; you can cancel until then.',
    erasure_cancelled: 'Cancelled. Your account stays as it is.',
    // Trade credit (trade-credit.md §5).
    lender_paying:
      'Order placed. Your business’s lender is paying it from your trade credit; it shows as paid once their transfer arrives.',
    // Supplier credit (supplier-credit.md §6; TD-17).
    supplier_credit_placed:
      'Order placed on the supplier’s credit. Pay the supplier directly by the due day; nothing is collected here.',
    lender_paid: 'The stand-in lender sent its transfer.',
    // The customer's own bookings (G1, TP-12).
    booking_moved: 'Booking moved. We have sent you the new time.',
    booking_cancelled: 'Booking cancelled. We have sent you a confirmation.',
    consultation_booked: 'Consultation booked. We have sent you the time and the link.',
    boq_row_corrected: 'Correction saved. The row’s earlier values are kept with it.',
    boq_carted_batch: 'This batch is in your cart. The rest wait below for the next one.',
    // B9 (TD-02): a BOQ read from a PDF by the AI.
    boq_pdf_read:
      'BOQ made from the PDF. Every row is a draft the AI read: check each against the file, then accept it, correct it or leave it out. None is matched or goes in your cart until you do.',
    boq_draft_accepted: 'Row accepted as read, and matched where we could. Check its product.',
    site_opened: 'Site added.',
    site_closed: 'Site closed. Its BOQs stay with the business.',
    // TD-04 (purchasing.md §7): a business's saved purchases.
    purchase_saved: 'Purchase saved for the business. Hand it on when it is ready.',
    purchase_revised: 'Saved as the next revision. Hand it on again when it is ready.',
    purchase_handed: 'Handed on. Members who place the business’s orders can take it now.',
    purchase_taken:
      'Its lines are in your cart, bought for the business. Check the cart, then check out.',
    purchase_returned: 'Sent back to its preparer with your note.',
    purchase_withdrawn: 'Purchase withdrawn. No cart was changed.',
    site_address_saved: 'Site address saved.',
    rfq_from_boq:
      'Request sent for the BOQ’s rows. Rows it does not ask for are listed below with why.',
    bills_accepted: 'You accepted the schedule. Your contractor now bills by measured quantity.',
    bills_declined: 'You declined the schedule.',
    bills_approved: 'Approved.',
    bills_disputed: 'Sent back to your contractor with your reason.',
    bills_returned: 'The bill went back to your contractor with your reason.',
  },
  hi: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_asked: 'माँगा गया। मालिक पुष्टि करेगा या मना करेगा; फिर आपसे जमा राशि माँगी जाएगी।',
    rental_cancelled: 'रद्द किया गया। आपकी दी गई जमा राशि पूरी लौटाई जाती है।',
    rental_claim_accepted: 'दावा स्वीकार किया गया। बाकी जमा राशि आपको लौटाई जाती है।',
    rental_disputed: 'विवाद दर्ज हुआ। हम मालिक की और आपकी बात देखकर तय करेंगे।',
    // Budgets (purchasing.md §10, TD-14).
    budget_set: 'बजट तय हुआ। अब से इसकी साइट की खरीदें इसमें गिनी जाती हैं।',
    budget_revised: 'बजट नए संस्करण के रूप में सहेजा गया।',
    budget_closed: 'बजट बंद हुआ। अब यह कोई खरीद नहीं गिनता।',
    overspend_asked: 'अतिरिक्त खर्च माँगा गया। यह निर्णय की प्रतीक्षा में है।',
    overspend_approved: 'अतिरिक्त खर्च स्वीकृत। बजट की सीमा बढ़ गई।',
    overspend_rejected: 'अतिरिक्त खर्च अस्वीकृत।',
    overspend_withdrawn: 'अनुरोध वापस लिया गया।',
    budget_policy_saved: 'बजट सेटिंग्स सहेजी गईं। अब से हर जाँच पर ये लागू होती हैं।',
    // Purchase orders (purchasing.md §9, TD-06).
    po_amended: 'नए संशोधन के रूप में सहेजा गया। आपूर्तिकर्ता से इसे स्वीकार करने को कहा गया है।',
    po_cancelled: 'खरीद आदेश रद्द हुआ। इसके लिए चुकाया गया पैसा लौटाया जा रहा है।',
    // Purchase approvals (purchasing.md §8, TD-05).
    approval_asked: 'स्वीकृति माँग ली गई। प्रतीक्षा के दौरान कुछ नहीं रोका जाता।',
    approval_approved: 'खरीद स्वीकृत हुई। ऑर्डर देने वाला सदस्य अब इसे ले सकता है।',
    approval_rejected: 'खरीद अस्वीकृत की गई।',
    approval_withdrawn: 'अनुरोध वापस लिया गया।',
    policy_saved: 'स्वीकृति नीति सहेज ली गई। यह अब से दिए जाने वाले ऑर्डरों पर लागू होती है।',
    signed: 'आपने अनुबंध पर हस्ताक्षर कर दिए हैं।',
    declined: 'आपने अनुबंध अस्वीकार कर दिया। इस पर कोई भुगतान नहीं हुआ है।',
    approved: 'मंज़ूर हो गया। पैसा आपके ठेकेदार को भेजा जा रहा है।',
    issue_raised: 'समस्या दर्ज हो गई। जब तक हम आपके साथ इसकी जाँच करते हैं, पैसा रोककर रखा जाएगा।',
    change_accepted:
      'बदलाव स्वीकार हो गया। आगे बढ़ने के लिए अनुबंध के नए संस्करण पर हस्ताक्षर करें।',
    change_rejected: 'बदलाव अस्वीकार हो गया। अनुबंध पहले जैसा ही रहेगा।',
    vendor_chosen: 'ठेकेदार चुन लिया गया। आपका अनुबंध तैयार किया जा रहा है।',
    quote_accepted: 'कोटेशन स्वीकार हो गया। आपका अनुबंध तैयार किया जा रहा है।',
    consult_booked: 'वीडियो परामर्श बुक हो गया। हमने आपको इसकी जानकारी भेज दी है।',
    cancelled: 'प्रोजेक्ट रद्द कर दिया गया। रोका गया सारा पैसा आपको वापस किया जा रहा है।',
    paid: 'भुगतान मिल गया। हम इसकी पुष्टि कर रहे हैं।',
    pdf_pending: 'अनुबंध की PDF अभी तैयार हो रही है; थोड़ी देर में फिर कोशिश करें।',
    report_pdf_pending: 'रिपोर्ट की PDF अभी तैयार हो रही है; थोड़ी देर में फिर कोशिश करें।',
    job_cancelled:
      'बुकिंग रद्द हो गई। इसके लिए रोका गया पैसा उसी तरीके से वापस भेजा जा रहा है जिससे आपने भुगतान किया था।',
    job_scheduled:
      'समय बुक हो गया। हम आपके पेशेवर की पुष्टि कर रहे हैं और आपको बताएँगे कि कौन आ रहा है।',
    job_approved: 'मंज़ूर हो गया। पैसा पेशेवर को भेजा जा रहा है।',
    job_issue: 'समस्या दर्ज हो गई। जब तक हम इसकी जाँच करते हैं, पैसा रोककर रखा जाएगा।',
    material_added: 'आपकी सामग्री सूची में जोड़ दिया गया।',
    material_changed: 'मात्रा बदल दी गई।',
    material_removed: 'आपकी सामग्री सूची से हटा दिया गया।',
    order_cancelled:
      'ऑर्डर रद्द हो गया। इसके लिए रोका गया पैसा उसी तरीके से वापस भेजा जा रहा है जिससे आपने भुगतान किया था।',
    checkout_cancelled:
      'ऑर्डर रद्द हो गया। कोई पैसा नहीं कटा, और आपकी चीज़ें अभी भी आपकी कार्ट में हैं।',
    claim_raised:
      'दावा दर्ज हो गया। जब तक हम विक्रेता के साथ इसकी जाँच करते हैं, पैसा रोककर रखा जाएगा।',
    order_received:
      'पुष्टि करने के लिए धन्यवाद। अगर कुछ भी खराब निकले, तो दिखाए गए समय तक इसकी शिकायत करें।',
    review_sent: 'धन्यवाद। हम हर समीक्षा को दिखाने से पहले जाँचते हैं।',
    review_withdrawn: 'आपकी समीक्षा वापस ले ली गई है। आप कभी भी नई समीक्षा लिख सकते हैं।',
    platform_rated: 'हमें रेटिंग देने के लिए धन्यवाद। हमारी टीम हर टिप्पणी पढ़ती है।',
    ticket_opened: 'अनुरोध मिल गया। हम नीचे दिखाए गए समय तक जवाब देंगे।',
    ticket_message: 'भेज दिया गया। हमारी टीम इसे आपके बाकी अनुरोध के साथ देखेगी।',
    ticket_reopened: 'भेज दिया गया, और आपका अनुरोध हमारी टीम के पास फिर से खुल गया है।',
    ticket_rated: 'हमारी मदद को रेटिंग देने के लिए धन्यवाद।',
    warranty_documents: 'सहेज लिया गया। आपके दस्तावेज़ इस वारंटी के साथ रहेंगे।',
    permit_paper_added: 'परमिट में जुड़ गया। आपका ठेकेदार इसे अब देखता है।',
    stage_document_uploaded: 'अपलोड हो गया। हम इसकी जाँच करेंगे और कुछ गड़बड़ हो तो आपको बताएँगे।',
    enquiry_sent: 'भेज दिया गया। पार्टनर आपको कॉल करेगा, और आप यहाँ विज़िट बुक कर सकते हैं।',
    enquiry_open: 'इस बारे में आपकी एक पूछताछ पहले से खुली है; वह यह है।',
    enquiry_visit_booked: 'विज़िट बुक हो गई। पार्टनर दिखाए गए समय पर आपका इंतज़ार करेगा।',
    enquiry_booking_asked: 'अनुरोध भेजा गया। बुक करने के लिए नीचे भुगतान करें।',
    enquiry_booked: 'बुक हो गया। पार्टनर आपके साथ विवरण पक्का करेगा।',
    enquiry_cancelled: 'पूछताछ रद्द हो गई। रखा गया कोई भी पैसा दिखाए गए नियम से लौटाया जाएगा।',
    request_filed: 'भेज दिया गया। इसे यहाँ देखते रहें; हर प्रगति पर हम आपको बताएँगे।',
    visit_booked: 'दोबारा विज़िट बुक हो गई। पेशेवर दिखाए गए समय पर आएँगे।',
    request_confirmed: 'धन्यवाद। अनुरोध का समाधान हो गया है।',
    request_reopened:
      'ठीक न होने के कारण वापस भेज दिया गया। यह नई समय-सीमाओं के साथ फिर से खुल गया है।',
    request_withdrawn: 'अनुरोध वापस ले लिया गया। आप वारंटी से कभी भी दोबारा अनुरोध कर सकते हैं।',
    amc_cancelled:
      'आपका प्लान रद्द कर दिया गया है। जो भी विज़िट अभी नहीं हुई है, उसका पैसा उसी तरीके से वापस किया जाएगा जिससे आपने भुगतान किया था; रिफ़ंड में कुछ कार्यदिवस लगते हैं।',
    gallery_shared:
      'धन्यवाद। अब हम इस प्रोजेक्ट की तस्वीरें दिखा सकते हैं, पर आपका नाम या पता कभी नहीं।',
    gallery_withdrawn:
      'हो गया। तस्वीरें एक मिनट के अंदर हमारी साइट से हट जाएँगी और फिर नहीं दिखाई जाएँगी।',
    preferences_saved: 'सहेज लिया गया। अब से संदेश आपकी पसंद के अनुसार भेजे जाएँगे।',
    device_removed: 'डिवाइस हटा दिया गया। इसे अब कोई सूचना नहीं मिलेगी।',
    marketing_on: 'हो गया। हम आपको ऑफ़र और खबरें भेज सकते हैं; इन्हें यहाँ कभी भी बंद करें।',
    marketing_off: 'हो गया। हम आपको कोई ऑफ़र या खबर नहीं भेजेंगे।',
    device_signed_out: 'उस डिवाइस से साइन आउट कर दिया गया है।',
    others_signed_out: 'बाकी सभी डिवाइस से साइन आउट कर दिया गया है।',
    invitation_accepted: 'आप व्यवसाय से जुड़ गए हैं। अब आप अपनी कार्ट से उसके लिए खरीद सकते हैं।',
    invitation_declined: 'निमंत्रण मना कर दिया गया।',
    contact_added: 'जोड़ दिया गया। अब से साइन-इन कोड इस पर भी आ सकते हैं।',
    contact_removed: 'हटा दिया गया। अब इस पर कुछ नहीं आएगा।',
    analytics_on:
      'धन्यवाद। आप दुकान में जो खोजते और देखते हैं, उसे हम केवल आपकी खाता आईडी के साथ गिनते हैं।',
    analytics_off: 'हो गया। आप दुकान में जो भी करते हैं, उसमें से हम कुछ भी नहीं गिनते।',
    personalisation_on:
      'हो गया। अब आपके बोर्ड और डिलीवर हुए ऑर्डर आपकी शैली के अनुसार कलेक्शन का क्रम तय करने में मदद करते हैं।',
    personalisation_off: 'हो गया। अब केवल आपके क्विज़ के जवाब आपकी शैली तय करते हैं।',
    style_moved: 'आपके क्विज़ के जवाब अब आपके खाते में हैं।',
    style_deleted: 'आपकी शैली प्रोफ़ाइल हटा दी गई है। कलेक्शन अपने सामान्य क्रम में दिखेंगे।',
    return_requested:
      'वापसी का अनुरोध हो गया। कूरियर इसे आपकी साइट से ले जाएगा; तब तक पैसा रोककर रखा जाएगा।',
    return_withdrawn: 'वापसी का अनुरोध वापस ले लिया गया। ऑर्डर वैसा ही रहेगा जैसा डिलीवर हुआ था।',
    debit_note_declined: 'मूल्य वृद्धि अस्वीकार की गई। ऑर्डर उसी कीमत पर रहेगा जो आपने चुकाई।',
    address_saved: 'पता सहेज लिया गया।',
    address_removed: 'पता हटा दिया गया।',
    address_default: 'अब हम सबसे पहले यही पता सुझाएँगे।',
    trade_sent:
      'भेज दिया गया। हम दो कार्यदिवसों के अंदर सरकारी रिकॉर्ड से आपके व्यवसाय की जाँच करेंगे।',
    points_redeemed:
      'हो गया। आपका नया कूपन नीचे “आपके कूपन” में है: इसके खत्म होने से पहले इसे अपनी कार्ट में लगाएँ।',
    rfq_posted:
      'अनुरोध भेज दिया गया। ये चीज़ें बेचने वाले विक्रेता इसे अब देख सकते हैं; उनकी बोलियाँ आते ही यहाँ दिखेंगी।',
    rfq_cancelled: 'अनुरोध रद्द हो गया। विक्रेता अब इस पर बोली नहीं लगा सकते।',
    boq_made:
      'BOQ बन गई। जहाँ हो सका, हर पंक्ति का मिलान कर दिया गया है; मिलान जाँचें, बाकी के लिए चुनें, फिर इसे अपनी कार्ट में जोड़ें।',
    boq_row_saved: 'पंक्ति सहेज ली गई।',
    boq_assisted:
      'AI ने जितना हो सका, मिलान कर दिया है। जब तक आप पुष्टि नहीं करते, उसके मिलान पर लेबल लगा रहेगा; हर एक को जाँचें।',
    boq_carted_some:
      'नीचे दी गई पंक्तियों को छोड़कर, मिलान हुई पंक्तियाँ आपकी कार्ट में हैं। आप अपनी कार्ट अब भी बदल सकते हैं।',
    boq_deleted: 'BOQ हटा दी गई। जो कुछ पहले से आपकी कार्ट में है, वह वहीं रहेगा।',
    labels_saved: 'सहेज लिया गया। अब से ऑर्डर इन्हीं से खोजा और जोड़ा जाएगा।',
    order_changed: 'आपका ऑर्डर बदल दिया गया और उसकी कीमत फिर से लगाई गई। नीचे नया कुल भुगतान करें।',
    receipt_pdf_pending: 'रसीद की PDF बन रही है; तैयार होते ही इसका लिंक यहाँ दिखेगा।',
    product_requested:
      'हमें आपका अनुरोध मिल गया है। हमारी टीम प्रोडक्ट जोड़ेगी या बताएगी कि क्यों नहीं।',
    statement_pdf_pending: 'स्टेटमेंट की PDF बन रही है; तैयार होते ही इसका लिंक यहाँ दिखेगा।',
    reorder_made:
      'रीऑर्डर सहेज लिया गया। तय दिन पर हम इसकी कीमत फिर से निकालकर आपको बताएँगे; चेकआउट करने तक कोई भुगतान नहीं होगा।',
    reorder_saved: 'रीऑर्डर बदल दिया गया।',
    reorder_paused: 'रोक दिया गया। जब तक आप इसे फिर से शुरू नहीं करते, यह पेश नहीं किया जाएगा।',
    reorder_resumed: 'फिर से शुरू हो गया। यह अपने अगले दिन फिर से पेश किया जाएगा।',
    reorder_ended: 'रीऑर्डर खत्म हो गया। इससे अब कुछ भी पेश नहीं किया जाएगा।',
    reorder_carted_some:
      'रीऑर्डर आज की कीमतों पर आपकी कार्ट में है, सिवाय नीचे बताई गई चीज़ों के, जिन्हें अभी खरीदा नहीं जा सकता।',
    snag_raised:
      'कमी दर्ज हो गई। आपके ठेकेदार इसे देख सकते हैं, और इसके ठीक होने तक इसके माइलस्टोन का पैसा रुका रहेगा।',
    snag_verified: 'धन्यवाद। कमी बंद कर दी गई है।',
    answers_saved: 'आपके जवाब सहेज लिए गए। बदलाव उनके नीचे दिखाया गया है।',
    snag_reopened: 'ठीक न होने के कारण आपके ठेकेदार को वापस भेज दिया गया।',
    snag_accepted: 'आपके शब्दों में स्वीकार कर लिया गया। अब यह कमी पैसे को नहीं रोकती।',
    snag_withdrawn: 'कमी वापस ले ली गई।',
    transmittal_acknowledged: 'पावती दी गई। आपका ठेकेदार देखता है कि ड्रॉइंग आपके पास हैं।',
    rfi_answered: 'उत्तर आपके ठेकेदार को भेजा गया।',
    delay_agreed: 'सहमति हो गई। पूर्णता तिथि और उसका देरी क्रेडिट अब लागू हैं।',
    delay_declined: 'अस्वीकार किया गया। आपका ठेकेदार दूसरी शर्तें प्रस्तावित कर सकता है।',
    holdup_accepted: 'स्वीकार किया गया। ये दिन तय तिथि को आगे बढ़ाते हैं।',
    holdup_disputed: 'आपत्ति दर्ज हुई। हमारी टीम आप दोनों के साथ इसे देखेगी।',
    export_requested:
      'पुष्टि हो गई। हम आपका डेटा इकट्ठा कर रहे हैं; तैयार होने पर डाउनलोड इसी पेज पर दिखेगा।',
    erasure_scheduled:
      'पुष्टि हो गई। आपका खाता नीचे दिखाई गई तारीख को मिटा दिया जाएगा; तब तक आप इसे रद्द कर सकते हैं।',
    erasure_cancelled: 'रद्द कर दिया गया। आपका खाता जैसा है वैसा ही रहेगा।',
    lender_paying:
      'ऑर्डर दे दिया गया। आपके व्यवसाय का ऋणदाता आपके ट्रेड क्रेडिट से इसका भुगतान कर रहा है; उनका ट्रांसफ़र आते ही यह भुगतान किया हुआ दिखेगा।',
    supplier_credit_placed:
      'ऑर्डर सप्लायर के क्रेडिट पर दे दिया गया। नियत तारीख तक सप्लायर को सीधे भुगतान करें; यहाँ कुछ नहीं लिया जाता।',
    lender_paid: 'अस्थायी ऋणदाता ने अपना ट्रांसफ़र भेज दिया है।',
    booking_moved: 'बुकिंग का समय बदल दिया गया। हमने आपको नया समय भेज दिया है।',
    booking_cancelled: 'बुकिंग रद्द हो गई। हमने आपको इसकी पुष्टि भेज दी है।',
    consultation_booked: 'परामर्श बुक हो गया। हमने आपको समय और लिंक भेज दिया है।',
    boq_row_corrected: 'सुधार सहेज लिया गया। पंक्ति के पुराने मान उसके साथ रखे गए हैं।',
    boq_carted_batch: 'यह हिस्सा आपकी कार्ट में है। बाकी नीचे अगले हिस्से का इंतज़ार कर रही हैं।',
    boq_pdf_read:
      'PDF से BOQ बन गई। हर पंक्ति AI का पढ़ा एक ड्राफ़्ट है: हर एक को फ़ाइल से मिलाएँ, फिर स्वीकार करें, सुधारें या छोड़ दें। तब तक कोई पंक्ति न मिलाई जाती है न कार्ट में जाती है।',
    boq_draft_accepted:
      'पंक्ति जैसी पढ़ी गई वैसी स्वीकार हुई, और जहाँ हो सका मिलाई गई। उसका उत्पाद जाँचें।',
    site_opened: 'साइट जोड़ दी गई।',
    site_closed: 'साइट बंद हो गई। उसके BOQ व्यवसाय के पास रहते हैं।',
    // TD-04 (purchasing.md §7): व्यवसाय की सहेजी गई खरीद।
    purchase_saved: 'खरीद व्यवसाय के लिए सहेज ली गई। तैयार होने पर इसे सौंप दें।',
    purchase_revised: 'अगले संशोधन के रूप में सहेजी गई। तैयार होने पर फिर सौंप दें।',
    purchase_handed: 'सौंप दी गई। व्यवसाय के ऑर्डर देने वाले सदस्य अब इसे ले सकते हैं।',
    purchase_taken:
      'इसकी पंक्तियाँ आपकी कार्ट में हैं, व्यवसाय के लिए खरीदी जाएँगी। कार्ट देखें, फिर चेकआउट करें।',
    purchase_returned: 'आपके नोट के साथ तैयार करने वाले को वापस भेज दी गई।',
    purchase_withdrawn: 'खरीद वापस ले ली गई। कोई कार्ट नहीं बदली।',
    site_address_saved: 'साइट का पता सहेज लिया गया।',
    rfq_from_boq:
      'BOQ की पंक्तियों के लिए अनुरोध भेजा गया। जो पंक्तियाँ यह नहीं माँगता, वे नीचे कारण सहित दी गई हैं।',
    bills_accepted: 'आपने सूची स्वीकार की। अब आपका ठेकेदार नापी गई मात्रा से बिल बनाएगा।',
    bills_declined: 'आपने सूची अस्वीकार की।',
    bills_approved: 'स्वीकृत।',
    bills_disputed: 'आपके कारण के साथ ठेकेदार को लौटाया गया।',
    bills_returned: 'बिल आपके कारण के साथ ठेकेदार को लौटाया गया।',
  },
  kn: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_asked:
      'ಕೇಳಲಾಗಿದೆ. ಮಾಲೀಕರು ದೃಢೀಕರಿಸುತ್ತಾರೆ ಅಥವಾ ನಿರಾಕರಿಸುತ್ತಾರೆ; ನಂತರ ನಿಮ್ಮಿಂದ ಠೇವಣಿ ಕೇಳಲಾಗುತ್ತದೆ.',
    rental_cancelled: 'ರದ್ದುಮಾಡಲಾಗಿದೆ. ನೀವು ಪಾವತಿಸಿದ ಠೇವಣಿ ಸಂಪೂರ್ಣ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ.',
    rental_claim_accepted: 'ಕ್ಲೇಮ್ ಒಪ್ಪಲಾಗಿದೆ. ಉಳಿದ ಠೇವಣಿ ನಿಮಗೆ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ.',
    rental_disputed: 'ವಿವಾದ ದಾಖಲಾಗಿದೆ. ಮಾಲೀಕರ ಮತ್ತು ನಿಮ್ಮ ವಿವರ ನೋಡಿ ನಾವು ನಿರ್ಧರಿಸುತ್ತೇವೆ.',
    // Budgets (purchasing.md §10, TD-14).
    budget_set: 'ಬಜೆಟ್ ನಿಗದಿಯಾಗಿದೆ. ಇನ್ನು ಮುಂದೆ ಅದರ ಸೈಟ್‌ನ ಖರೀದಿಗಳು ಇದರಲ್ಲಿ ಎಣಿಕೆಯಾಗುತ್ತವೆ.',
    budget_revised: 'ಬಜೆಟ್ ಹೊಸ ಆವೃತ್ತಿಯಾಗಿ ಉಳಿಸಲಾಗಿದೆ.',
    budget_closed: 'ಬಜೆಟ್ ಮುಚ್ಚಲಾಗಿದೆ. ಇದು ಇನ್ನು ಯಾವುದೇ ಖರೀದಿಯನ್ನು ಎಣಿಸುವುದಿಲ್ಲ.',
    overspend_asked: 'ಹೆಚ್ಚುವರಿ ಖರ್ಚು ಕೇಳಲಾಗಿದೆ. ಇದು ನಿರ್ಧಾರಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ.',
    overspend_approved: 'ಹೆಚ್ಚುವರಿ ಖರ್ಚು ಅನುಮೋದಿಸಲಾಗಿದೆ. ಬಜೆಟ್‌ನ ಮಿತಿ ಹೆಚ್ಚಿದೆ.',
    overspend_rejected: 'ಹೆಚ್ಚುವರಿ ಖರ್ಚು ತಿರಸ್ಕರಿಸಲಾಗಿದೆ.',
    overspend_withdrawn: 'ಕೋರಿಕೆಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    budget_policy_saved:
      'ಬಜೆಟ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಇನ್ನು ಮುಂದೆ ಪ್ರತಿ ಪರಿಶೀಲನೆಗೆ ಅವು ಅನ್ವಯಿಸುತ್ತವೆ.',
    // Purchase orders (purchasing.md §9, TD-06).
    po_amended: 'ಹೊಸ ಪರಿಷ್ಕರಣೆಯಾಗಿ ಉಳಿಸಲಾಗಿದೆ. ಅದನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಲು ಪೂರೈಕೆದಾರರನ್ನು ಕೇಳಲಾಗಿದೆ.',
    po_cancelled: 'ಖರೀದಿ ಆದೇಶ ರದ್ದಾಗಿದೆ. ಅದಕ್ಕೆ ಪಾವತಿಸಿದ ಹಣವನ್ನು ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.',
    // Purchase approvals (purchasing.md §8, TD-05).
    approval_asked: 'ಅನುಮೋದನೆ ಕೇಳಲಾಗಿದೆ. ಕಾಯುವಾಗ ಏನನ್ನೂ ಹಿಡಿದಿಡುವುದಿಲ್ಲ.',
    approval_approved:
      'ಖರೀದಿಯನ್ನು ಅನುಮೋದಿಸಲಾಗಿದೆ. ಆರ್ಡರ್ ಮಾಡುವ ಸದಸ್ಯರು ಈಗ ಅದನ್ನು ತೆಗೆದುಕೊಳ್ಳಬಹುದು.',
    approval_rejected: 'ಖರೀದಿಯನ್ನು ತಿರಸ್ಕರಿಸಲಾಗಿದೆ.',
    approval_withdrawn: 'ಕೋರಿಕೆಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    policy_saved: 'ಅನುಮೋದನಾ ನೀತಿಯನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಇದು ಇನ್ನು ಮುಂದೆ ಮಾಡುವ ಖರೀದಿಗಳಿಗೆ ಅನ್ವಯಿಸುತ್ತದೆ.',
    signed: 'ನೀವು ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿದ್ದೀರಿ.',
    declined: 'ನೀವು ಒಪ್ಪಂದವನ್ನು ನಿರಾಕರಿಸಿದ್ದೀರಿ. ಇದರ ಮೇಲೆ ಯಾವುದೇ ಹಣ ಪಾವತಿಯಾಗಿಲ್ಲ.',
    approved: 'ಅನುಮೋದಿಸಲಾಗಿದೆ. ಹಣ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹೋಗುತ್ತಿದೆ.',
    issue_raised:
      'ಸಮಸ್ಯೆಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ನಾವು ನಿಮ್ಮೊಂದಿಗೆ ಇದನ್ನು ಪರಿಶೀಲಿಸುವವರೆಗೆ ಹಣವನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    change_accepted: 'ಬದಲಾವಣೆಯನ್ನು ಒಪ್ಪಲಾಗಿದೆ. ಮುಂದುವರಿಯಲು ಒಪ್ಪಂದದ ಹೊಸ ಆವೃತ್ತಿಗೆ ಸಹಿ ಮಾಡಿ.',
    change_rejected: 'ಬದಲಾವಣೆಯನ್ನು ತಿರಸ್ಕರಿಸಲಾಗಿದೆ. ಒಪ್ಪಂದ ಹಿಂದಿನಂತೆಯೇ ಇರುತ್ತದೆ.',
    vendor_chosen: 'ಗುತ್ತಿಗೆದಾರರನ್ನು ಆಯ್ಕೆ ಮಾಡಲಾಗಿದೆ. ನಿಮ್ಮ ಒಪ್ಪಂದವನ್ನು ಸಿದ್ಧಪಡಿಸಲಾಗುತ್ತಿದೆ.',
    quote_accepted: 'ಕೊಟೇಶನ್ ಒಪ್ಪಲಾಗಿದೆ. ನಿಮ್ಮ ಒಪ್ಪಂದವನ್ನು ಸಿದ್ಧಪಡಿಸಲಾಗುತ್ತಿದೆ.',
    consult_booked: 'ವೀಡಿಯೊ ಸಮಾಲೋಚನೆ ಬುಕ್ ಆಗಿದೆ. ನಾವು ನಿಮಗೆ ವಿವರಗಳನ್ನು ಕಳುಹಿಸಿದ್ದೇವೆ.',
    cancelled: 'ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದಾಗಿದೆ. ತಡೆಹಿಡಿದ ಹಣವನ್ನು ನಿಮಗೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.',
    paid: 'ಪಾವತಿ ಬಂದಿದೆ. ನಾವು ಅದನ್ನು ದೃಢೀಕರಿಸುತ್ತಿದ್ದೇವೆ.',
    pdf_pending: 'ಒಪ್ಪಂದದ PDF ಇನ್ನೂ ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    report_pdf_pending: 'ವರದಿಯ PDF ಇನ್ನೂ ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    job_cancelled:
      'ಬುಕಿಂಗ್ ರದ್ದಾಗಿದೆ. ಇದಕ್ಕಾಗಿ ತಡೆಹಿಡಿದ ಹಣ ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ಹಿಂತಿರುಗುತ್ತಿದೆ.',
    job_scheduled:
      'ಸಮಯ ಬುಕ್ ಆಗಿದೆ. ನಿಮ್ಮ ವೃತ್ತಿಪರರನ್ನು ನಾವು ದೃಢೀಕರಿಸುತ್ತಿದ್ದೇವೆ ಮತ್ತು ಯಾರು ಬರುತ್ತಾರೆ ಎಂದು ತಿಳಿಸುತ್ತೇವೆ.',
    job_approved: 'ಅನುಮೋದಿಸಲಾಗಿದೆ. ಹಣ ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತಿದೆ.',
    job_issue: 'ಸಮಸ್ಯೆಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ನಾವು ಇದನ್ನು ಪರಿಶೀಲಿಸುವವರೆಗೆ ಹಣವನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    material_added: 'ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳ ಪಟ್ಟಿಗೆ ಸೇರಿಸಲಾಗಿದೆ.',
    material_changed: 'ಪ್ರಮಾಣವನ್ನು ಬದಲಾಯಿಸಲಾಗಿದೆ.',
    material_removed: 'ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳ ಪಟ್ಟಿಯಿಂದ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    order_cancelled:
      'ಆರ್ಡರ್ ರದ್ದಾಗಿದೆ. ಇದಕ್ಕಾಗಿ ತಡೆಹಿಡಿದ ಹಣ ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ಹಿಂತಿರುಗುತ್ತಿದೆ.',
    checkout_cancelled:
      'ಆರ್ಡರ್ ರದ್ದಾಗಿದೆ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ, ಮತ್ತು ನಿಮ್ಮ ವಸ್ತುಗಳು ಇನ್ನೂ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ.',
    claim_raised:
      'ಕ್ಲೈಮ್ ದಾಖಲಿಸಲಾಗಿದೆ. ನಾವು ಮಾರಾಟಗಾರರೊಂದಿಗೆ ಇದನ್ನು ಪರಿಶೀಲಿಸುವವರೆಗೆ ಹಣವನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    order_received: 'ದೃಢೀಕರಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ಏನಾದರೂ ಹಾಳಾಗಿದ್ದರೆ, ತೋರಿಸಿರುವ ಸಮಯದೊಳಗೆ ತಿಳಿಸಿ.',
    review_sent: 'ಧನ್ಯವಾದಗಳು. ಪ್ರತಿ ವಿಮರ್ಶೆಯನ್ನು ತೋರಿಸುವ ಮೊದಲು ನಾವು ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    review_withdrawn: 'ನಿಮ್ಮ ವಿಮರ್ಶೆಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಹೊಸದನ್ನು ಬರೆಯಬಹುದು.',
    platform_rated: 'ನಮಗೆ ರೇಟಿಂಗ್ ನೀಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ನಮ್ಮ ತಂಡ ಪ್ರತಿ ಅಭಿಪ್ರಾಯವನ್ನೂ ಓದುತ್ತದೆ.',
    ticket_opened: 'ವಿನಂತಿ ಬಂದಿದೆ. ಕೆಳಗೆ ತೋರಿಸಿರುವ ಸಮಯದೊಳಗೆ ನಾವು ಉತ್ತರಿಸುತ್ತೇವೆ.',
    ticket_message: 'ಕಳುಹಿಸಲಾಗಿದೆ. ನಮ್ಮ ತಂಡ ಇದನ್ನು ನಿಮ್ಮ ವಿನಂತಿಯ ಉಳಿದ ಭಾಗದೊಂದಿಗೆ ನೋಡುತ್ತದೆ.',
    ticket_reopened: 'ಕಳುಹಿಸಲಾಗಿದೆ, ಮತ್ತು ನಿಮ್ಮ ವಿನಂತಿ ನಮ್ಮ ತಂಡದ ಬಳಿ ಮತ್ತೆ ತೆರೆದಿದೆ.',
    ticket_rated: 'ನಮ್ಮ ಸಹಾಯಕ್ಕೆ ರೇಟಿಂಗ್ ನೀಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು.',
    warranty_documents: 'ಉಳಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ದಾಖಲೆಗಳು ಈ ವಾರಂಟಿಯೊಂದಿಗೆ ಇರುತ್ತವೆ.',
    permit_paper_added: 'ಪರವಾನಗಿಗೆ ಸೇರಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಈಗ ಇದನ್ನು ನೋಡುತ್ತಾರೆ.',
    stage_document_uploaded:
      'ಅಪ್‌ಲೋಡ್ ಆಗಿದೆ. ನಾವು ಇದನ್ನು ಪರಿಶೀಲಿಸಿ, ಏನಾದರೂ ತಪ್ಪಿದ್ದರೆ ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ.',
    enquiry_sent:
      'ಕಳುಹಿಸಲಾಗಿದೆ. ಪಾಲುದಾರರು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತಾರೆ, ಮತ್ತು ನೀವು ಇಲ್ಲಿ ಭೇಟಿ ಬುಕ್ ಮಾಡಬಹುದು.',
    enquiry_open: 'ಇದರ ಬಗ್ಗೆ ನಿಮ್ಮ ಒಂದು ವಿಚಾರಣೆ ಈಗಾಗಲೇ ತೆರೆದಿದೆ; ಅದು ಇಲ್ಲಿದೆ.',
    enquiry_visit_booked: 'ಭೇಟಿ ಬುಕ್ ಆಗಿದೆ. ತೋರಿಸಿದ ಸಮಯಕ್ಕೆ ಪಾಲುದಾರರು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಾರೆ.',
    enquiry_booking_asked: 'ಕೇಳಲಾಗಿದೆ. ಬುಕ್ ಮಾಡಲು ಕೆಳಗೆ ಪಾವತಿಸಿ.',
    enquiry_booked: 'ಬುಕ್ ಆಗಿದೆ. ಪಾಲುದಾರರು ನಿಮ್ಮೊಂದಿಗೆ ವಿವರಗಳನ್ನು ದೃಢಪಡಿಸುತ್ತಾರೆ.',
    enquiry_cancelled:
      'ವಿಚಾರಣೆ ರದ್ದಾಗಿದೆ. ಹಿಡಿದಿಟ್ಟ ಯಾವುದೇ ಹಣವನ್ನು ತೋರಿಸಿದ ನಿಯಮದಂತೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ.',
    request_filed:
      'ಕಳುಹಿಸಲಾಗಿದೆ. ಇದನ್ನು ಇಲ್ಲಿ ಗಮನಿಸುತ್ತಿರಿ; ಪ್ರತಿ ಹಂತದಲ್ಲೂ ನಾವು ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ.',
    visit_booked: 'ಮರುಭೇಟಿ ಬುಕ್ ಆಗಿದೆ. ವೃತ್ತಿಪರರು ತೋರಿಸಿರುವ ಸಮಯಕ್ಕೆ ಬರುತ್ತಾರೆ.',
    request_confirmed: 'ಧನ್ಯವಾದಗಳು. ವಿನಂತಿ ಪರಿಹಾರವಾಗಿದೆ.',
    request_reopened:
      'ಸರಿಯಾಗಿಲ್ಲವೆಂದು ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ. ಇದು ಹೊಸ ಗಡುವುಗಳೊಂದಿಗೆ ಮತ್ತೆ ತೆರೆದಿದೆ.',
    request_withdrawn: 'ವಿನಂತಿಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ವಾರಂಟಿಯಿಂದ ಮತ್ತೆ ಕೇಳಬಹುದು.',
    amc_cancelled:
      'ನಿಮ್ಮ ಪ್ಲಾನ್ ರದ್ದಾಗಿದೆ. ಇನ್ನೂ ನಡೆಯದ ಪ್ರತಿ ಭೇಟಿಯ ಹಣವನ್ನು ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ; ಮರುಪಾವತಿಗೆ ಕೆಲವು ಕೆಲಸದ ದಿನಗಳು ಬೇಕಾಗುತ್ತವೆ.',
    gallery_shared:
      'ಧನ್ಯವಾದಗಳು. ಈಗ ನಾವು ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಫೋಟೋಗಳನ್ನು ತೋರಿಸಬಹುದು, ಆದರೆ ನಿಮ್ಮ ಹೆಸರು ಅಥವಾ ವಿಳಾಸವನ್ನು ಎಂದಿಗೂ ಅಲ್ಲ.',
    gallery_withdrawn:
      'ಆಯಿತು. ಫೋಟೋಗಳನ್ನು ಒಂದು ನಿಮಿಷದೊಳಗೆ ನಮ್ಮ ಸೈಟ್‌ನಿಂದ ತೆಗೆಯಲಾಗುತ್ತದೆ ಮತ್ತು ಮತ್ತೆ ತೋರಿಸಲಾಗುವುದಿಲ್ಲ.',
    preferences_saved: 'ಉಳಿಸಲಾಗಿದೆ. ಇನ್ನು ಮುಂದೆ ಸಂದೇಶಗಳು ನಿಮ್ಮ ಆಯ್ಕೆಗಳಂತೆ ಬರುತ್ತವೆ.',
    device_removed: 'ಸಾಧನವನ್ನು ತೆಗೆದುಹಾಕಲಾಗಿದೆ. ಇದಕ್ಕೆ ಇನ್ನು ಯಾವುದೇ ಅಧಿಸೂಚನೆಗಳು ಬರುವುದಿಲ್ಲ.',
    marketing_on:
      'ಆಯಿತು. ನಾವು ನಿಮಗೆ ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿಗಳನ್ನು ಕಳುಹಿಸಬಹುದು; ಯಾವಾಗ ಬೇಕಾದರೂ ಇಲ್ಲಿ ಅವುಗಳನ್ನು ನಿಲ್ಲಿಸಿ.',
    marketing_off: 'ಆಯಿತು. ನಾವು ನಿಮಗೆ ಯಾವುದೇ ಆಫರ್ ಅಥವಾ ಸುದ್ದಿ ಕಳುಹಿಸುವುದಿಲ್ಲ.',
    device_signed_out: 'ಆ ಸಾಧನದಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಲಾಗಿದೆ.',
    others_signed_out: 'ಉಳಿದ ಎಲ್ಲಾ ಸಾಧನಗಳಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಲಾಗಿದೆ.',
    invitation_accepted: 'ನೀವು ವ್ಯವಹಾರಕ್ಕೆ ಸೇರಿದ್ದೀರಿ. ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಿಂದ ಅದಕ್ಕಾಗಿ ಖರೀದಿಸಬಹುದು.',
    invitation_declined: 'ಆಹ್ವಾನವನ್ನು ನಿರಾಕರಿಸಲಾಗಿದೆ.',
    contact_added: 'ಸೇರಿಸಲಾಗಿದೆ. ಇನ್ನು ಮುಂದೆ ಸೈನ್ ಇನ್ ಕೋಡ್‌ಗಳು ಇದಕ್ಕೂ ಬರಬಹುದು.',
    contact_removed: 'ತೆಗೆದುಹಾಕಲಾಗಿದೆ. ಇನ್ನು ಇದಕ್ಕೆ ಏನೂ ಬರುವುದಿಲ್ಲ.',
    analytics_on:
      'ಧನ್ಯವಾದಗಳು. ಅಂಗಡಿಯಲ್ಲಿ ನೀವು ಹುಡುಕುವುದು ಮತ್ತು ನೋಡುವುದನ್ನು ನಾವು ನಿಮ್ಮ ಖಾತೆ ಐಡಿಯೊಂದಿಗೆ ಮಾತ್ರ ಎಣಿಸುತ್ತೇವೆ.',
    analytics_off: 'ಆಯಿತು. ಅಂಗಡಿಯಲ್ಲಿ ನೀವು ಮಾಡುವ ಯಾವುದನ್ನೂ ನಾವು ಎಣಿಸುವುದಿಲ್ಲ.',
    personalisation_on:
      'ಆಯಿತು. ಈಗ ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ತಲುಪಿದ ಆರ್ಡರ್‌ಗಳು ನಿಮ್ಮ ಶೈಲಿಗೆ ತಕ್ಕಂತೆ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಜೋಡಿಸಲು ನೆರವಾಗುತ್ತವೆ.',
    personalisation_off: 'ಆಯಿತು. ಈಗ ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಮಾತ್ರ ನಿಮ್ಮ ಶೈಲಿಯನ್ನು ರೂಪಿಸುತ್ತವೆ.',
    style_moved: 'ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಈಗ ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿವೆ.',
    style_deleted:
      'ನಿಮ್ಮ ಶೈಲಿ ಪ್ರೊಫೈಲ್ ಅಳಿಸಲಾಗಿದೆ. ಕಲೆಕ್ಷನ್‌ಗಳು ಅವುಗಳ ಸಾಮಾನ್ಯ ಕ್ರಮದಲ್ಲಿ ಕಾಣುತ್ತವೆ.',
    return_requested:
      'ಹಿಂದಿರುಗಿಸಲು ಕೇಳಲಾಗಿದೆ. ಕೊರಿಯರ್ ಇದನ್ನು ನಿಮ್ಮ ಸೈಟ್‌ನಿಂದ ತೆಗೆದುಕೊಂಡು ಹೋಗುತ್ತದೆ; ಅಲ್ಲಿಯವರೆಗೆ ಹಣವನ್ನು ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    return_withdrawn: 'ಹಿಂದಿರುಗಿಸುವಿಕೆಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ. ಆರ್ಡರ್ ತಲುಪಿದಂತೆಯೇ ಇರುತ್ತದೆ.',
    debit_note_declined: 'ಬೆಲೆ ಏರಿಕೆಯನ್ನು ನಿರಾಕರಿಸಲಾಗಿದೆ. ಆರ್ಡರ್ ನೀವು ಪಾವತಿಸಿದ ಬೆಲೆಯಲ್ಲೇ ಇರುತ್ತದೆ.',
    address_saved: 'ವಿಳಾಸ ಉಳಿಸಲಾಗಿದೆ.',
    address_removed: 'ವಿಳಾಸ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    address_default: 'ಈಗ ನಾವು ಮೊದಲು ಸೂಚಿಸುವ ವಿಳಾಸ ಇದೇ.',
    trade_sent:
      'ಕಳುಹಿಸಲಾಗಿದೆ. ಎರಡು ಕೆಲಸದ ದಿನಗಳೊಳಗೆ ನಾವು ಸರ್ಕಾರಿ ದಾಖಲೆಗಳೊಂದಿಗೆ ನಿಮ್ಮ ವ್ಯಾಪಾರವನ್ನು ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    points_redeemed:
      'ಆಯಿತು. ನಿಮ್ಮ ಹೊಸ ಕೂಪನ್ ಕೆಳಗೆ “ನಿಮ್ಮ ಕೂಪನ್‌ಗಳು” ಅಡಿಯಲ್ಲಿದೆ: ಅದು ಮುಗಿಯುವ ಮೊದಲು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಬಳಸಿ.',
    rfq_posted:
      'ವಿನಂತಿ ಕಳುಹಿಸಲಾಗಿದೆ. ಈ ವಸ್ತುಗಳನ್ನು ಮಾರುವ ಮಾರಾಟಗಾರರು ಈಗ ಇದನ್ನು ನೋಡುತ್ತಾರೆ; ಅವರ ಬಿಡ್‌ಗಳು ಬಂದಂತೆ ಇಲ್ಲಿ ಕಾಣುತ್ತವೆ.',
    rfq_cancelled: 'ವಿನಂತಿ ರದ್ದಾಗಿದೆ. ಮಾರಾಟಗಾರರು ಇನ್ನು ಇದಕ್ಕೆ ಬಿಡ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    boq_made:
      'BOQ ಸಿದ್ಧವಾಗಿದೆ. ಸಾಧ್ಯವಾದಲ್ಲೆಲ್ಲಾ ಪ್ರತಿ ಸಾಲನ್ನು ಹೊಂದಿಸಲಾಗಿದೆ; ಹೊಂದಾಣಿಕೆಗಳನ್ನು ಪರಿಶೀಲಿಸಿ, ಉಳಿದವಕ್ಕೆ ಆಯ್ಕೆ ಮಾಡಿ, ನಂತರ ಅದನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ.',
    boq_row_saved: 'ಸಾಲು ಉಳಿಸಲಾಗಿದೆ.',
    boq_assisted:
      'AI ಸಾಧ್ಯವಾದಷ್ಟನ್ನು ಹೊಂದಿಸಿದೆ. ನೀವು ದೃಢೀಕರಿಸುವವರೆಗೆ ಅದರ ಹೊಂದಾಣಿಕೆಗಳಿಗೆ ಗುರುತು ಇರುತ್ತದೆ; ಪ್ರತಿಯೊಂದನ್ನೂ ಪರಿಶೀಲಿಸಿ.',
    boq_carted_some:
      'ಕೆಳಗೆ ಪಟ್ಟಿ ಮಾಡಿರುವವನ್ನು ಬಿಟ್ಟು, ಹೊಂದಿಸಿದ ಸಾಲುಗಳು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ. ನಿಮ್ಮ ಕಾರ್ಟ್ ಅನ್ನು ಈಗಲೂ ಬದಲಾಯಿಸಬಹುದು.',
    boq_deleted: 'BOQ ಅಳಿಸಲಾಗಿದೆ. ಈಗಾಗಲೇ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿರುವುದು ಅಲ್ಲೇ ಇರುತ್ತದೆ.',
    labels_saved:
      'ಉಳಿಸಲಾಗಿದೆ. ಇನ್ನು ಮುಂದೆ ಆರ್ಡರ್ ಅನ್ನು ಇವುಗಳ ಮೂಲಕ ಹುಡುಕಲಾಗುತ್ತದೆ ಮತ್ತು ಒಟ್ಟು ಮಾಡಲಾಗುತ್ತದೆ.',
    order_changed:
      'ನಿಮ್ಮ ಆರ್ಡರ್ ಬದಲಾಯಿಸಲಾಗಿದೆ ಮತ್ತು ಮತ್ತೆ ಬೆಲೆ ನಿಗದಿಯಾಗಿದೆ. ಕೆಳಗೆ ಹೊಸ ಒಟ್ಟು ಮೊತ್ತವನ್ನು ಪಾವತಿಸಿ.',
    receipt_pdf_pending: 'ರಸೀದಿ PDF ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸಿದ್ಧವಾದ ತಕ್ಷಣ ಅದರ ಲಿಂಕ್ ಇಲ್ಲಿ ಕಾಣುತ್ತದೆ.',
    product_requested:
      'ನಿಮ್ಮ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ. ನಮ್ಮ ತಂಡ ಉತ್ಪನ್ನವನ್ನು ಸೇರಿಸುತ್ತದೆ ಅಥವಾ ಏಕೆ ಇಲ್ಲ ಎಂದು ತಿಳಿಸುತ್ತದೆ.',
    statement_pdf_pending:
      'ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸಿದ್ಧವಾದ ತಕ್ಷಣ ಅದರ ಲಿಂಕ್ ಇಲ್ಲಿ ಕಾಣುತ್ತದೆ.',
    reorder_made:
      'ಮರು-ಆರ್ಡರ್ ಉಳಿಸಲಾಗಿದೆ. ಅದರ ದಿನದಂದು ನಾವು ಮತ್ತೆ ಬೆಲೆ ಲೆಕ್ಕ ಹಾಕಿ ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ; ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುವವರೆಗೆ ಏನನ್ನೂ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ.',
    reorder_saved: 'ಮರು-ಆರ್ಡರ್ ಬದಲಾಯಿಸಲಾಗಿದೆ.',
    reorder_paused: 'ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ನೀವು ಮತ್ತೆ ಆರಂಭಿಸುವವರೆಗೆ ಇದನ್ನು ನೀಡಲಾಗುವುದಿಲ್ಲ.',
    reorder_resumed: 'ಮತ್ತೆ ಆರಂಭಿಸಲಾಗಿದೆ. ಇದನ್ನು ಅದರ ಮುಂದಿನ ದಿನದಂದು ಮತ್ತೆ ನೀಡಲಾಗುತ್ತದೆ.',
    reorder_ended: 'ಮರು-ಆರ್ಡರ್ ಮುಗಿದಿದೆ. ಇದರಿಂದ ಇನ್ನು ಏನನ್ನೂ ನೀಡಲಾಗುವುದಿಲ್ಲ.',
    reorder_carted_some:
      'ಮರು-ಆರ್ಡರ್ ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ, ಕೆಳಗೆ ಹೆಸರಿಸಿದ ವಸ್ತುಗಳನ್ನು ಬಿಟ್ಟು; ಅವುಗಳನ್ನು ಈಗ ಖರೀದಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    snag_raised:
      'ದೋಷವನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಇದನ್ನು ನೋಡುತ್ತಾರೆ, ಮತ್ತು ಇದು ಪರಿಹಾರವಾಗುವವರೆಗೆ ಅದರ ಮೈಲ್‌ಸ್ಟೋನ್‌ನ ಹಣ ಕಾಯುತ್ತದೆ.',
    snag_verified: 'ಧನ್ಯವಾದಗಳು. ದೋಷವನ್ನು ಮುಚ್ಚಲಾಗಿದೆ.',
    answers_saved: 'ನಿಮ್ಮ ಉತ್ತರಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಬದಲಾವಣೆಯನ್ನು ಅವುಗಳ ಕೆಳಗೆ ತೋರಿಸಲಾಗಿದೆ.',
    snag_reopened: 'ಸರಿಯಾಗಿಲ್ಲವೆಂದು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ.',
    snag_accepted: 'ನಿಮ್ಮ ಮಾತುಗಳಲ್ಲಿ ಒಪ್ಪಲಾಗಿದೆ. ಈ ದೋಷ ಇನ್ನು ಹಣವನ್ನು ತಡೆಹಿಡಿಯುವುದಿಲ್ಲ.',
    snag_withdrawn: 'ದೋಷವನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    transmittal_acknowledged:
      'ಸ್ವೀಕರಿಸಲಾಗಿದೆ. ರೇಖಾಚಿತ್ರಗಳು ನಿಮ್ಮ ಬಳಿ ಇವೆ ಎಂದು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ನೋಡುತ್ತಾರೆ.',
    rfi_answered: 'ಉತ್ತರವನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಕಳುಹಿಸಲಾಗಿದೆ.',
    delay_agreed: 'ಒಪ್ಪಲಾಗಿದೆ. ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ ಮತ್ತು ಅದರ ವಿಳಂಬ ಕ್ರೆಡಿಟ್ ಈಗ ಜಾರಿಯಲ್ಲಿವೆ.',
    delay_declined: 'ನಿರಾಕರಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಬೇರೆ ಷರತ್ತುಗಳನ್ನು ಸೂಚಿಸಬಹುದು.',
    holdup_accepted: 'ಒಪ್ಪಲಾಗಿದೆ. ಈ ದಿನಗಳು ಒಪ್ಪಿದ ದಿನಾಂಕವನ್ನು ಮುಂದೂಡುತ್ತವೆ.',
    holdup_disputed: 'ಆಕ್ಷೇಪಿಸಲಾಗಿದೆ. ನಮ್ಮ ತಂಡ ನಿಮ್ಮಿಬ್ಬರೊಂದಿಗೆ ಇದನ್ನು ಪರಿಶೀಲಿಸುತ್ತದೆ.',
    export_requested:
      'ದೃಢೀಕರಿಸಲಾಗಿದೆ. ನಾವು ನಿಮ್ಮ ಡೇಟಾವನ್ನು ಸಂಗ್ರಹಿಸುತ್ತಿದ್ದೇವೆ; ಸಿದ್ಧವಾದಾಗ ಡೌನ್‌ಲೋಡ್ ಈ ಪುಟದಲ್ಲಿ ಕಾಣುತ್ತದೆ.',
    erasure_scheduled:
      'ದೃಢೀಕರಿಸಲಾಗಿದೆ. ಕೆಳಗೆ ತೋರಿಸಿರುವ ದಿನಾಂಕದಂದು ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಅಳಿಸಲಾಗುತ್ತದೆ; ಅಲ್ಲಿಯವರೆಗೆ ನೀವು ಇದನ್ನು ರದ್ದುಗೊಳಿಸಬಹುದು.',
    erasure_cancelled: 'ರದ್ದುಗೊಳಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ಖಾತೆ ಈಗಿರುವಂತೆಯೇ ಇರುತ್ತದೆ.',
    lender_paying:
      'ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ. ನಿಮ್ಮ ವ್ಯಾಪಾರದ ಸಾಲದಾತರು ನಿಮ್ಮ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್‌ನಿಂದ ಇದನ್ನು ಪಾವತಿಸುತ್ತಿದ್ದಾರೆ; ಅವರ ವರ್ಗಾವಣೆ ಬಂದ ನಂತರ ಇದು ಪಾವತಿಯಾಗಿದೆ ಎಂದು ಕಾಣುತ್ತದೆ.',
    supplier_credit_placed:
      'ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ. ಬಾಕಿ ದಿನದೊಳಗೆ ಸರಬರಾಜುದಾರರಿಗೆ ನೇರವಾಗಿ ಪಾವತಿಸಿ; ಇಲ್ಲಿ ಏನನ್ನೂ ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ.',
    lender_paid: 'ಬದಲಿ ಸಾಲದಾತರು ತಮ್ಮ ವರ್ಗಾವಣೆಯನ್ನು ಕಳುಹಿಸಿದ್ದಾರೆ.',
    booking_moved: 'ಬುಕಿಂಗ್ ಸಮಯ ಬದಲಾಗಿದೆ. ಹೊಸ ಸಮಯವನ್ನು ನಿಮಗೆ ಕಳುಹಿಸಿದ್ದೇವೆ.',
    booking_cancelled: 'ಬುಕಿಂಗ್ ರದ್ದಾಗಿದೆ. ಇದರ ದೃಢೀಕರಣವನ್ನು ನಿಮಗೆ ಕಳುಹಿಸಿದ್ದೇವೆ.',
    consultation_booked: 'ಸಮಾಲೋಚನೆ ಬುಕ್ ಆಗಿದೆ. ಸಮಯ ಮತ್ತು ಲಿಂಕ್ ಅನ್ನು ನಿಮಗೆ ಕಳುಹಿಸಿದ್ದೇವೆ.',
    boq_row_corrected: 'ತಿದ್ದುಪಡಿ ಉಳಿಸಲಾಗಿದೆ. ಸಾಲಿನ ಹಿಂದಿನ ಮೌಲ್ಯಗಳನ್ನು ಅದರೊಂದಿಗೆ ಇಡಲಾಗಿದೆ.',
    boq_carted_batch: 'ಈ ಭಾಗ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ. ಉಳಿದವು ಕೆಳಗೆ ಮುಂದಿನದಕ್ಕಾಗಿ ಕಾಯುತ್ತಿವೆ.',
    boq_pdf_read:
      'PDF ನಿಂದ BOQ ಮಾಡಲಾಗಿದೆ. ಪ್ರತಿ ಸಾಲು AI ಓದಿದ ಕರಡು: ಪ್ರತಿಯೊಂದನ್ನು ಫೈಲ್‌ನೊಂದಿಗೆ ಹೋಲಿಸಿ, ನಂತರ ಒಪ್ಪಿ, ಸರಿಪಡಿಸಿ ಅಥವಾ ಬಿಡಿ. ಅಲ್ಲಿಯವರೆಗೆ ಯಾವುದೂ ಹೊಂದಿಸಲ್ಪಡುವುದಿಲ್ಲ, ಕಾರ್ಟ್‌ಗೂ ಹೋಗುವುದಿಲ್ಲ.',
    boq_draft_accepted:
      'ಸಾಲನ್ನು ಓದಿದಂತೆಯೇ ಒಪ್ಪಲಾಗಿದೆ, ಸಾಧ್ಯವಾದಲ್ಲಿ ಹೊಂದಿಸಲಾಗಿದೆ. ಅದರ ಉತ್ಪನ್ನವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    site_opened: 'ಸೈಟ್ ಸೇರಿಸಲಾಗಿದೆ.',
    site_closed: 'ಸೈಟ್ ಮುಚ್ಚಲಾಗಿದೆ. ಅದರ BOQ ಗಳು ವ್ಯವಹಾರದ ಬಳಿಯೇ ಉಳಿಯುತ್ತವೆ.',
    // TD-04 (purchasing.md §7): ವ್ಯವಹಾರದ ಉಳಿಸಿದ ಖರೀದಿಗಳು.
    purchase_saved: 'ಖರೀದಿಯನ್ನು ವ್ಯವಹಾರಕ್ಕಾಗಿ ಉಳಿಸಲಾಗಿದೆ. ಸಿದ್ಧವಾದಾಗ ಅದನ್ನು ಒಪ್ಪಿಸಿ.',
    purchase_revised: 'ಮುಂದಿನ ಪರಿಷ್ಕರಣೆಯಾಗಿ ಉಳಿಸಲಾಗಿದೆ. ಸಿದ್ಧವಾದಾಗ ಮತ್ತೆ ಒಪ್ಪಿಸಿ.',
    purchase_handed: 'ಒಪ್ಪಿಸಲಾಗಿದೆ. ವ್ಯವಹಾರದ ಆರ್ಡರ್ ಮಾಡುವ ಸದಸ್ಯರು ಈಗ ಅದನ್ನು ತೆಗೆದುಕೊಳ್ಳಬಹುದು.',
    purchase_taken:
      'ಇದರ ಸಾಲುಗಳು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ, ವ್ಯವಹಾರಕ್ಕಾಗಿ ಖರೀದಿಸಲಾಗುತ್ತವೆ. ಕಾರ್ಟ್ ನೋಡಿ, ನಂತರ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    purchase_returned: 'ನಿಮ್ಮ ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ ಸಿದ್ಧಪಡಿಸಿದವರಿಗೆ ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ.',
    purchase_withdrawn: 'ಖರೀದಿಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ. ಯಾವ ಕಾರ್ಟ್ ಕೂಡ ಬದಲಾಗಿಲ್ಲ.',
    site_address_saved: 'ಸೈಟ್ ವಿಳಾಸವನ್ನು ಉಳಿಸಲಾಗಿದೆ.',
    rfq_from_boq:
      'BOQ ಸಾಲುಗಳಿಗೆ ವಿನಂತಿ ಕಳುಹಿಸಲಾಗಿದೆ. ಇದು ಕೇಳದ ಸಾಲುಗಳನ್ನು ಕಾರಣದೊಂದಿಗೆ ಕೆಳಗೆ ಪಟ್ಟಿ ಮಾಡಲಾಗಿದೆ.',
    bills_accepted:
      'ನೀವು ಪಟ್ಟಿಯನ್ನು ಒಪ್ಪಿದ್ದೀರಿ. ಈಗ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಅಳೆದ ಪ್ರಮಾಣದ ಮೇಲೆ ಬಿಲ್ ಮಾಡುತ್ತಾರೆ.',
    bills_declined: 'ನೀವು ಪಟ್ಟಿಯನ್ನು ನಿರಾಕರಿಸಿದ್ದೀರಿ.',
    bills_approved: 'ಒಪ್ಪಲಾಗಿದೆ.',
    bills_disputed: 'ನಿಮ್ಮ ಕಾರಣದೊಂದಿಗೆ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹಿಂದಿರುಗಿಸಲಾಗಿದೆ.',
    bills_returned: 'ಬಿಲ್ ನಿಮ್ಮ ಕಾರಣದೊಂದಿಗೆ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹಿಂತಿರುಗಿತು.',
  },
});
