// The customer area's errors by code: the API's own codes the customer can meet, the app's, and
// GENERIC for any other. Hindi and Kannada: machine drafts for the owner's translator to review
// (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const errors = defineCatalogue('errors', {
  en: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_form: "That did not work. Open the machine's page again.",
    rental_period: 'Give a start and an end in India time, the end after the start.',
    rental_units: 'Say how many units, from 1.',
    rental_site: "For a delivery, give the site's address.",
    rental_reason: 'Say why, in 3 to 1,000 characters.',
    RENTALS_OFF: 'This owner does not take bookings just now.',
    RENTAL_UNIT_NOT_OFFERED:
      'The owner has no rate for that. Choose the hour, day or month it shows.',
    RENTAL_NOTICE_TOO_SHORT:
      'That starts too soon for the owner to get it ready. Start a little later.',
    RENTAL_TOO_LONG: 'That is longer than the owner hires for at once. Ask for a shorter period.',
    RENTAL_TOO_FAR_AHEAD: 'That is too far ahead to book. Choose dates sooner.',
    RENTAL_OWN_EQUIPMENT: 'This machine belongs to a business you are part of.',
    RENTAL_UNITS_TAKEN:
      'That many units are not free for those dates. Choose fewer or other dates.',
    RENTAL_QUANTITY_INVALID: 'The machine has fewer units than that.',
    RENTAL_PERIOD_INVALID: 'The end must come after the start.',
    RENTAL_HANDOVER_UNAVAILABLE: 'The owner does not offer that handover. Choose the other.',
    RENTAL_SITE_REQUIRED: "For a delivery, give the site's address.",
    RENTAL_OPERATOR_UNAVAILABLE: 'No operator comes with this machine.',
    RENTAL_TOO_MANY_OPEN: 'You have many hires waiting. Finish or cancel one first.',
    RENTAL_WINDOW_CLOSED: 'The time to answer the claim has passed.',
    // Budgets (purchasing.md §10, TD-14).
    budget_amount: 'Write the amount in rupees, like 150000 or 150000.50.',
    budget_note: 'Keep the note to 300 characters.',
    overspend_reason: 'Say why it is needed, in 3 to 300 characters.',
    BUDGET_EXCEEDED:
      'This purchase goes over a budget of its site. Ask to spend over the budget, or ask an owner to raise it.',
    BUDGET_EXISTS: 'This site already has an open budget for that. Change that budget instead.',
    BUDGET_LIMIT: 'This site has as many open budgets as allowed. Close one first.',
    BUDGET_INVALID:
      'This budget cannot be saved. Choose an open site of the business and a category it sells.',
    BUDGET_CHANGED: 'The budget was changed since you opened it. Look at it as it is now.',
    OVERSPEND_LIMIT: 'Too many overspend requests are waiting. Decide or withdraw one first.',
    OVERSPEND_OWN_REQUEST: 'Someone other than the member who asked decides this overspend.',
    OVERSPEND_NOT_YOURS: 'The business’s policy does not name you to decide this.',
    OVERSPEND_OTHER_SITE: 'You approve purchases for other sites only.',
    OVERSPEND_OVER_LIMIT: 'This overspend is above the amount you may approve.',
    OVERSPEND_DECIDED: 'This request is no longer waiting. Look at it as it is now.',
    // A business's budget policy (purchasing.md §10.8).
    BUDGET_NOT_YOURS: 'The business’s budget settings do not let you set budgets.',
    BUDGET_OTHER_SITE: 'You set budgets for other sites only.',
    BUDGET_OVER_LIMIT: 'This budget is above the amount you may approve.',
    BUDGET_POLICY_CHANGED:
      'The budget settings were saved again since you opened them. Look at them as they are now.',
    BUDGET_POLICY_INVALID: 'These budget settings cannot be saved. Choose one of each.',
    OVERSPEND_REQUEST_ENDED:
      'The request for approval it is for is no longer waiting or approved. Choose another.',
    // Purchase approvals (purchasing.md §8, TD-05).
    policy_amount: 'Write the amount in rupees, like 15000 or 15000.50.',
    policy_tolerance: 'Write the price rise as a percentage between 0 and 100.',
    policy_limit: 'Write each limit in rupees, or leave it empty for any amount.',
    PURCHASE_APPROVAL_REQUIRED:
      'The business’s policy asks for approval of this purchase before it is placed. Save it as a purchase and ask for approval.',
    PURCHASE_APPROVAL_PENDING:
      'This purchase is waiting for approval. It can be taken and ordered once it is approved.',
    PURCHASE_APPROVAL_STALE:
      'What is being bought is no longer what was approved: the goods, units, seller, site, payment or price changed. Ask for approval again.',
    PURCHASE_APPROVAL_REVOKED:
      'The member who approved this purchase may no longer approve it. Ask for approval again.',
    PURCHASE_APPROVAL_EXPIRED: 'This request ran out of time. Ask for approval again.',
    PURCHASE_APPROVAL_DECIDED: 'This request is no longer waiting. Look at it as it is now.',
    PURCHASE_APPROVAL_NOT_NEEDED: 'The business’s policy asks for no approval of this purchase.',
    PURCHASE_APPROVAL_LIMIT:
      'Too many requests are waiting for approval. Decide or withdraw one first.',
    PURCHASE_APPROVAL_OWN_REQUEST:
      'Someone other than the member who asked approves this purchase.',
    PURCHASE_APPROVAL_NOT_YOURS:
      'The business’s policy does not name you to approve this purchase.',
    PURCHASE_APPROVAL_OTHER_SITE: 'You approve purchases for other sites only.',
    PURCHASE_APPROVAL_OVER_LIMIT: 'This purchase is above the amount you may approve.',
    PURCHASE_POLICY_INVALID:
      'This policy cannot be saved. Name each member once, and only members and sites of the business.',
    PURCHASE_POLICY_CHANGED:
      'The policy was saved again since you opened it. Look at it as it is now.',
    PURCHASE_NOT_BUYABLE:
      'Some of its lines cannot be bought at the site now. Save the purchase again without them, then ask.',
    PURCHASE_NOT_OPEN: 'This purchase is no longer being worked on.',
    NOTHING_TO_APPROVE: 'Nothing of this can be bought now, so there is nothing to approve.',
    GENERIC: 'That did not work; try again.',
    CHANNEL_REQUIRED: 'Keep at least one channel for orders, payments and work.',
    CONSENT_MISSING: 'Agree to offers and news on your privacy page first.',
    CATEGORY_LOCKED: 'Sign-in codes and security alerts cannot be switched off.',
    form: 'Something on the form was missing; try again.',
    // A service's request questions (adaptability.md §6.1).
    CUSTOM_FIELD_INVALID:
      'Some answers to the questions about the work do not fit; check them and try again.',
    CUSTOM_FIELD_FORBIDDEN: 'Some of those answers cannot be changed here.',
    CUSTOM_FIELD_LOCKED:
      'Your answers can no longer be changed at this stage. Message us if something is wrong.',
    // Data rights (data-rights.md §3, §4.1).
    STEP_UP_REQUIRED: 'Confirm with the code we send you first.',
    STEP_UP_UNAVAILABLE: 'We cannot check your code just now; try again in a minute.',
    // Invitations to a business and the account's contacts (R2-30, R0-05).
    ALREADY_MEMBER: 'You are already in that business.',
    INVITATION_GONE: 'That invitation was withdrawn or has lapsed.',
    TEAM_FULL: 'That business has no room for another person; ask its owner.',
    IDENTITY_IN_USE: 'That phone or email is already on another account.',
    LAST_IDENTITY: 'Keep at least one phone or email to sign in with.',
    CONTACT_INVALID: 'That phone number or email address is not valid.',
    DATA_REQUEST_OPEN: 'You already have one under way; see below.',
    DATA_EXPORT_NOT_READY: 'Your download is not ready yet; try again shortly.',
    // TD-06 (purchasing.md §9): a business's purchase orders.
    po_date: 'Give the date wanted as a calendar date, or leave it empty.',
    po_terms: 'Keep the terms and instructions to 1,000 characters.',
    po_reason: 'Say why it is cancelled in 3 to 500 characters.',
    PURCHASE_ORDER_CHANGED:
      'This purchase order has a later revision. Look at it as it is now, then try again.',
    PURCHASE_ORDER_NOT_OPEN: 'This purchase order is cancelled and cannot be amended.',
    PURCHASE_ORDER_DISPATCHED:
      'Its goods are already dispatched, so it can no longer be amended. Ask for a return once they arrive.',
    PURCHASE_ORDER_UNCHANGED: 'Nothing was changed, so no new revision was saved.',
    PURCHASE_ORDER_REVISIONS_FULL:
      'This purchase order has as many revisions as one may have. Cancel it and order again.',
    // TD-04 (purchasing.md §7): a business's saved purchases, and placing what is the business's.
    purchase_name: 'Name the purchase in 1 to 80 characters.',
    purchase_note: 'Keep the note to 300 characters, and say why when sending a purchase back.',
    purchase_place: 'Choose a site, or name the city it is delivered to (and a 6-digit PIN code).',
    PURCHASE_CHANGED: 'This purchase was saved again since you opened it. Look at it as it is now.',
    PURCHASE_NOT_HANDED: 'This purchase is not waiting to be taken. Look at it as it is now.',
    NOTHING_TO_TAKE: 'None of its lines can be bought at the site now. The reasons are below.',
    NOT_PREPARER: 'Only the member who prepared this purchase can do that.',
    PURCHASE_LIMIT: 'The business has too many open saved purchases. Withdraw one first.',
    PURCHASE_TOO_LARGE: 'That is more lines than one saved purchase holds.',
    PLACE_REQUIRED: 'Say where it is delivered: a site with an address, or the city.',
    SITE_ADDRESS_REQUIRED: 'Give the site one of the business’s addresses first.',
    CONTEXT_INVALID: 'That site is closed, or is not a site of the business. Choose an open one.',
    INSTALLATION_NOT_AT_SITE:
      'Installation cannot be bought with an order for a business’s site. Take it off in the cart first.',
    NOTHING_TO_REORDER: 'That order has no goods to buy again.',
    BUYER_ORG_REQUIRED:
      'This cart carries a business’s BOQ rows or site. Buy it for that business, from the cart.',
    PLACE_NOT_ALLOWED:
      'Your role prepares this business’s purchases but does not place them. Save the cart for the business and hand it to a member who does.',
    INVALID_TRANSITION: 'That is no longer possible; refresh to see where it stands.',
    erase_confirm: 'Tick the box to confirm you understand the erasure cannot be undone.',
    contact: 'Enter your email address or mobile number.',
    code: 'Enter the 6-digit code.',
    issue_short: 'Describe the issue in a sentence or two.',
    // Snags (qc-snags-handover.md §6).
    // Delay terms (delay-terms.md §6).
    DELAY_TERMS_CHANGED: 'The terms changed meanwhile; look at them again.',
    DELAY_TERMS_OFF: 'Delay terms are not offered on this project now.',
    DELAY_TERMS_INVALID:
      'The proposed completion date has passed; ask your contractor for a new one.',
    DELAY_TERMS_INVALID_STATE: 'These terms were already answered.',
    HANDOVER_DONE: 'The handover is done, so the delay terms can no longer change.',
    NOT_ASSIGNEE: 'This question is for your contractor’s team, not for you.',
    RFI_CHANGED: 'This question changed since you opened it; look again.',
    RFI_INVALID: 'Write your answer, up to 2,000 characters.',
    TRANSMITTAL_CHANGED: 'This transmittal changed since you opened it; look again.',
    HOLDUP_INVALID_STATE: 'This hold-up was already answered.',
    DELAY_NOTE_INVALID: 'Say why in 10 to 500 characters.',
    delay_note: 'Say why in 10 to 500 characters.',
    SNAGS_OPEN:
      'Open snags hold this payment. Verify their fixes, or accept a snag as it is in writing, first.',
    MILESTONE_SETTLED:
      'This milestone is already paid, so it takes no snag. Ask us for help instead.',
    SNAG_NOT_YOURS: 'Only who raised this snag can withdraw it.',
    PHOTO_NOT_ALLOWED: 'Add photos you took yourself, and wait for them to upload.',
    PROJECT_NOT_ACTIVE: 'This project is not under way.',
    snag_title: 'Say what the snag is in a few words.',
    snag_reason: 'Say in a few words what is still wrong.',
    snag_statement: 'Write in your own words that you accept it as it is (at least 10 characters).',
    snag_acknowledge: 'Tick the box to confirm the money may then be released with this snag.',
    cancel_reason: 'Tell us why you are cancelling.',
    GALLERY_NOT_AVAILABLE: 'Photos can be shared once the project has a contract.',
    payment_unavailable: 'Online payment is not available yet; we will call you to pay.',
    address: 'Add the site address, with a 6-digit PIN code and the name of the person there.',
    scope: 'Tell us a little more about the work (10 characters or more).',
    project_photos: 'A request takes up to 20 site photos; keep fewer.',
    OTP_RATE_LIMITED: 'Too many codes requested. Try again shortly.',
    MEDIA_QUOTA_EXCEEDED:
      'That is a lot of files for one day; try again tomorrow, or ask us for help.',
    MEDIA_UPLOADER_NOT_ALLOWED: 'That kind of file cannot be added here.',
    MEDIA_MISMATCH: 'That file is not the kind of file it says it is; choose another.',
    RATE_LIMITED: 'Too many tries at once; wait a minute and try again.',
    ADULT_DECLARATION_REQUIRED:
      'This service is for adults. Tick “I am 18 or over” and enter your code again to create your account.',
    OTP_INVALID: 'That code is not right. Check it and try again.',
    OTP_EXPIRED: 'That code has expired. Ask for a new one.',
    OTP_LOCKED: 'Too many wrong codes. Ask for a new one.',
    OTP_DELIVERY_FAILED: 'We could not send a code just now; try again.',
    ADDRESS_CONTACT_REQUIRED: 'Add the name of the person at the site to its address.',
    ADDRESS_NOT_FOUND: 'Choose one of your addresses.',
    // vendor-workspaces.md W3, W6.
    INVITE_NOT_YOURS:
      'This invitation is for another phone or email. Sign in with the one your vendor invited.',
    ESCROW_OFF: 'You pay your vendor directly on this project; nothing is paid here.',
    SERVICE_UNAVAILABLE: 'We do not offer this service yet.',
    SITE_CHANGED: 'The site changed since the quotes were made; call us to go on.',
    VENDOR_AT_CAPACITY: 'This contractor cannot take more work now; choose another quote.',
    COMMISSION_UNSET: 'We cannot draw up the contract just now; call us to go on.',
    CONTRACT_PDF_NOT_READY: 'The contract is still being prepared; try again in a moment.',
    CONTRACT_NOT_SIGNED: 'Both of you sign the contract before paying.',
    SIGNATURE_DECLINED: 'This contract was declined.',
    ESIGN_EXCLUDED: 'This contract cannot be signed online; call us to sign it on paper.',
    ESTAMP_UNAVAILABLE: 'We could not stamp the contract just now; try again in a minute.',
    ESTAMP_MISMATCH: 'The contract’s stamp needs our attention; we will call you about signing.',
    PAYMENT_IN_PROGRESS: 'A payment is under way; wait for it to finish.',
    PAYMENT_LAPSING: 'The last payment window just closed; try again in a minute.',
    INSPECTION_FEE_NOT_PAYABLE: 'This inspection fee is not waiting for payment; refresh the page.',
    APPROVAL_PENDING:
      'A milestone is waiting for your approval; approve it or raise an issue first.',
    MILESTONE_OUT_OF_ORDER: 'An earlier milestone comes first.',
    MILESTONE_RELEASED: 'That milestone has already been paid; write to us below.',
    SLOT_TAKEN: 'That time was just taken; choose another.',
    NOT_DELIVERED: 'Choose a time once your goods are delivered.',
    JOB_NOT_SCHEDULABLE: 'This job already has its time.',
    THREAD_UNAVAILABLE: 'Messages are unavailable for a moment; try again.',
    // Questions on a quote line (quote-comparison.md §4).
    question_empty: 'Write your question about the line first.',
    QUESTIONS_CLOSED:
      'This quote takes no more questions: a newer version or another quote was chosen.',
    LINE_NOT_FOUND: 'That line is no longer in the quote; refresh the comparison.',
    IDEMPOTENCY_KEY_REUSED: 'That message was already sent; refresh the page.',
    CONFLICT: 'Something changed meanwhile; refresh and try again.',
    // Payment plans (milestone-plans.md §3): nobody is told of a refusal, so the customer asks.
    PLAN_CHANGED: 'The payment plan changed since you looked; check it again, then accept.',
    CONTRACT_PLAN_INVALID:
      'This project’s payment plan needs adjusting by our team before a contract can be drawn up. Write to us or call us and we will sort it out.',
    // Large payments by bank transfer (bank-transfers.md §3).
    BANK_TRANSFER_BELOW_MIN:
      'This payment is below what bank transfers take; pay this one at the checkout.',
    // A material order paid by bank transfer (material-bank-transfer.md T2, TD-13).
    BANK_TRANSFER_UNAVAILABLE:
      'Paying by bank transfer is not available for this order; pay at checkout instead.',
    BANK_TRANSFER_EMI: 'A no-cost EMI plan is paid at checkout, not by bank transfer.',
    // A deposit at checkout and the balance later (partial-payments.md D1, D4; TD-16).
    DEPOSIT_UNAVAILABLE:
      'Paying a deposit is not available for this order; pay the whole amount instead.',
    DEPOSIT_PERCENT: 'That deposit percentage is not offered; choose the deposit again.',
    DEPOSIT_EMI: 'A no-cost EMI plan pays the whole price; it cannot go with a deposit.',
    DEPOSIT_TRADE_CREDIT: 'Trade credit pays the whole order; it cannot go with a deposit.',
    DEPOSIT_BANK_TRANSFER: 'A deposit is paid at checkout, not by bank transfer.',
    DEPOSIT_NOTHING:
      'No seller’s part of this order is large enough for a deposit; pay the whole amount instead.',
    BALANCE_NOT_DUE: 'This order has no balance to pay now; refresh to see where it stands.',
    BALANCE_PROCESSING:
      'A payment of this balance is being confirmed; wait a moment, then refresh.',
    // FG-05 (gst-documents.md §3): a seller's price increase on an invoiced order.
    DEBIT_NOTE_INVALID_STATE:
      'This price increase can no longer be paid or declined; refresh to see where it stands.',
    DEBIT_NOTE_PROCESSING:
      'A payment into this order is being confirmed; wait a moment, then refresh.',
    DEBIT_NOTE_NOT_PAYABLE:
      'This order was not paid online, so the increase cannot be paid here; ask our support.',
    NOT_FUNDING: 'This milestone has no payment open. See your project for what is next.',
    // EMI and project financing (financing.md §5, §7).
    EMI_PLAN_UNKNOWN:
      'That EMI plan is not offered for this amount now. Nothing was taken; choose again below.',
    NO_COST_EMI_UNAVAILABLE:
      'No-cost EMI is not available on that plan now. Nothing was taken; pay in full or choose EMI on the payment page.',
    PARTNER_PAYING:
      'Your lender is paying this milestone. It shows as paid once their transfer arrives.',
    CONSENT_REQUIRED: 'Tick the box to agree to share these details with the lender.',
    PHONE_REQUIRED: 'Add and verify a mobile number in your account first; the lender needs it.',
    FINANCING_UNAVAILABLE:
      'Financing is unavailable just now. Nothing was sent; try again shortly.',
    FINANCING_OPEN: 'This project already has an application in progress.',
    FINANCING_AMOUNT: 'Ask for at most what is left to pay on the project.',
    FINANCING_TENURE: 'Choose a loan term the lender offers.',
    FINANCING_EXPIRED: 'The lender’s offer has lapsed. Apply again if you still want the loan.',
    FINANCING_NOT_ACCEPTED: 'Accept your lender’s approved loan first.',
    FINANCING_INSUFFICIENT:
      'What is left of your loan does not cover this milestone; pay it another way.',
    FINANCING_IN_USE:
      'The lender has paid a milestone from this loan; to end it, contact the lender.',
    KFS_CHANGED: 'The lender’s terms changed; read them again before you accept.',
    // Trade credit (trade-credit.md §5, §7).
    TRADE_ACCOUNT_UNVERIFIED: 'Trade credit is for a verified trade account.',
    TRADE_CREDIT_AMOUNT: 'Ask for a limit of at least ₹1 and at most ₹1 crore.',
    TRADE_CREDIT_IN_USE:
      'The lender has paid orders from this credit line; to close it, contact the lender.',
    TRADE_CREDIT_NONE:
      'Your business has no accepted credit line. Nothing was taken; pay another way or apply first.',
    TRADE_CREDIT_SHORT:
      'What is left of your trade credit does not cover this order. Nothing was taken; pay another way.',
    TRADE_CREDIT_OWNER: 'Only the business’s owners pay with its trade credit.',
    TRADE_CREDIT_BUSINESS: 'Choose your business in the cart to pay with its trade credit.',
    TRADE_CREDIT_EMI: 'Trade credit is not paid with an EMI plan; choose one or the other.',
    // Supplier credit (supplier-credit.md D5, D7, Q7; TD-17).
    SUPPLIER_CREDIT_UNAVAILABLE:
      'Credit from this supplier is not open for this order. Nothing was taken; pay another way.',
    SUPPLIER_CREDIT_BUSINESS: 'Choose your business in the cart to buy on a supplier’s credit.',
    SUPPLIER_CREDIT_ONE_SUPPLIER:
      'A supplier’s credit pays for its own goods only; take the other suppliers’ goods out of the cart.',
    SUPPLIER_CREDIT_NOT_WITH:
      'Credit does not pay for an EMI plan, a deposit, a shared vehicle, an installation, a sample or a promotion; take it off, or pay another way.',
    SUPPLIER_CREDIT_TERMS: 'Accept the supplier’s credit limit and days before ordering on credit.',
    SUPPLIER_CREDIT_OVERDUE:
      'An order on this credit is past its due day; pay the supplier before ordering on credit again.',
    SUPPLIER_CREDIT_OVER_LIMIT:
      'This order is above what is available on the supplier’s credit. Nothing was taken; ask the supplier to approve it, or pay another way.',
    SUPPLIER_CREDIT_NO_APPROVER: 'This supplier does not approve orders over the credit limit.',
    SUPPLIER_CREDIT_APPROVAL:
      'The supplier’s approval cannot be used for this order: it ended, or the order is larger.',
    SUPPLIER_CREDIT_ASK_OPEN:
      'A request is already waiting for the supplier; wait for its answer or withdraw it.',
    SUPPLIER_CREDIT_NOT_OVER:
      'This order fits what is available; place it on credit without an approval.',
    SUPPLIER_CREDIT_LIMIT: 'That amount is above what this supplier may give on one account.',
    SUPPLIER_CREDIT_APPROVAL_STATE: 'That request was already answered or withdrawn.',
    SUPPLIER_CREDIT_CLOSED: 'This credit account is closed.',
    trade_credit_no_business: 'Trade credit is for the owner of a verified trade account.',
    // Quick jobs (public-site.md §3; quick-jobs.md §5).
    slot: 'Choose a time for the job.',
    reason: 'Tell us why you are cancelling (a few words).',
    TOO_LATE_TO_CANCEL: 'It is less than 4 hours to the start, so we cancel it for you: call us.',
    JOB_NOT_CANCELLABLE: 'This job cannot be cancelled now; approve it or raise an issue.',
    JOB_INVALID_STATE: 'That step is not open for this job any more; refresh to see where it is.',
    JOB_RELEASED: 'This job has already been paid out; write to us or call us.',
    JOB_NOT_PAYABLE: 'This booking is no longer waiting for payment.',
    PAYMENT_LAPSED: 'The time to pay ran out and the time was let go. Book again.',
    PACKAGE_QUOTE_EXPIRED:
      'That price has expired (prices hold for 15 days). Start again for today’s price.',
    PACKAGE_QUOTE_USED: 'That price is already booked. Start again to book another job.',
    PACKAGE_QUOTE_NOT_FOUND: 'We could not find that price; start again.',
    PACKAGE_QUOTE_ELSEWHERE: 'That price belongs to a project; start again to book a job.',
    NOT_A_QUICK_JOB: 'This package is not bookable online; ask us to call.',
    SLOT_UNAVAILABLE: 'That time is no longer free; choose another.',
    START_IN_PAST: 'That time has passed; choose another.',
    SITE_STATE_UNKNOWN: 'We could not read the state from that address; check it and try again.',
    VENDOR_NOT_MATCHED:
      'No professional serves that PIN code at that time yet; try another time, or ask us to call.',
    QUANTITY_OUT_OF_RANGE: 'That quantity is outside what this package covers.',
    QUANTITY_INVALID: 'Give the quantity as a number, with at most two decimals.',
    PACKAGE_NOT_OFFERED: 'This package is not offered in that city yet.',
    PACKAGE_CHANGED: 'The package changed a moment ago; start again for the new price.',
    // Materials (materials-orders.md §3, §5).
    material_quantity: 'Give the quantity as a whole number.',
    wanted_by: 'Choose a delivery date, or leave it empty.',
    claim_text: 'Describe the damage in a sentence or two.',
    claim_photos: 'Add between 1 and 10 photos of the damage, and wait for them to upload.',
    claim_photo_type: 'Photos must be JPEG, PNG, WebP or HEIC, each under 15 MB.',
    // The upload route's own refusals (R1-52 APP-16).
    MEDIA_TOO_LARGE: 'That photo is over 15 MB; choose a smaller one.',
    MEDIA_TYPE_NOT_ALLOWED: 'Photos must be JPEG, PNG, WebP or HEIC, each under 15 MB.',
    UNSUPPORTED_MEDIA_TYPE: 'Photos must be JPEG, PNG, WebP or HEIC, each under 15 MB.',
    LENGTH_REQUIRED: 'That photo could not be uploaded; try again.',
    UNAUTHENTICATED: 'You were signed out; sign in again and add the photo once more.',
    forbidden: 'That photo could not be uploaded from here; reload the page and try again.',
    material_minimum:
      'One of the quantities is below what the seller sells; raise it on your list.',
    PAYMENTS_UNAVAILABLE: 'Payments are unavailable for a moment; try again shortly.',
    LIST_ITEM_NOT_FOUND: 'That item is no longer on your list; refresh the page.',
    claim_lines: 'Say how many of which item arrived damaged.',
    upload_failed: 'That photo could not be uploaded; try again.',
    // AMC plans (amc-plans.md §4).
    amc_not_offered:
      'This plan is not offered at that address yet. Choose another plan or address.',
    amc_price_changed:
      'The plan’s price changed while you were choosing. Nothing was taken; check the new price and buy again.',
    PLAN_UNAVAILABLE: 'This plan is not sold just now.',
    PLAN_OVERLAPS:
      'This address already has a plan for this service for those dates. See it under Your AMC plans.',
    PAY_WITH_PLAN: 'This visit is paid with its AMC plan; pay the plan instead.',
    PAY_WITH_ORDER: 'This installation is paid with its order; pay the order instead.',
    RENEWAL_EXISTS: 'This plan has already been renewed.',
    RENEWAL_CLOSED: 'Renewing opens 30 days before the plan ends and closes 30 days after.',
    NOT_RENEWABLE: 'This plan cannot be renewed.',
    NOT_CANCELLABLE: 'This plan can no longer be cancelled.',
    NOT_PAYABLE: 'This plan is not waiting for payment.',
    NOT_YET_OPEN: 'This visit’s window has not opened yet; choose its time from the date shown.',
    AFTER_PLAN_END: 'Choose a time on or before the plan’s last day.',
    amc_reason: 'Tell us in a few words why you are cancelling.',
    // The warranty wallet's documents (warranties.md §4).
    // A paper the customer adds to a permit (permits.md PM5, Q11, TX-02).
    permit_paper_type:
      'A paper is a PDF of up to 10 MB, or a photo (JPEG, PNG, WebP or HEIC) of up to 15 MB.',
    PERMITS_OFF: 'Your contractor’s permit checklist is not taking papers just now.',
    PERMIT_CLOSED: 'This permit no longer takes papers: it is with the authority or settled.',
    PERMIT_FILE_TAKEN: 'That file is already used elsewhere. Upload it again.',
    PERMIT_FILES_FULL: 'This permit holds as many papers as it may.',
    PERMIT_FILE_UNKNOWN: 'The file has not finished uploading. Try again.',
    warranty_document_type: 'Documents must be a PDF, JPEG or PNG, each under 10 MB.',
    STAGE_DOCUMENT_REJECTED: 'That file was turned down; upload a different one.',
    STAGE_DOCUMENTS_LIMIT: 'This document already has 10 files; we review those first.',
    STAGE_DOCUMENT_NOT_ASKED: 'This document is no longer asked for; reload the page.',
    STAGE_DOCUMENT_FILE: 'That file did not reach us; upload it again.',
    STAGE_MILESTONE_INVALID: 'This document belongs to another stage now; reload the page.',
    STAGE_CLOSED: 'This work is closed, so nothing more is uploaded to it.',
    // Enquiries, visits and bookings (adaptability.md §5.2, R3-23).
    ENQUIRY_STATE: 'This enquiry has moved on; reload the page to see where it is.',
    ENQUIRY_FORBIDDEN: 'You cannot do that on this enquiry.',
    ENQUIRY_VISIT_BY_OPS: 'Our team books the visits for this line; we will call you.',
    ENQUIRY_BOOKING_OPEN: 'A booking is open; cancel the enquiry instead.',
    ENQUIRY_AMOUNT_REFUSED: 'The partner sets this booking’s amount.',
    ENQUIRY_AMOUNT_REQUIRED:
      'This has no price to book at yet; the partner will send you the amount.',
    ENQUIRY_MONEY_MODE_REFUSED: 'A property sale takes no booking money here.',
    ENQUIRY_BOOKING_RELEASING:
      'The money is being paid to the partner now, so the booking can no longer be cancelled here.',
    ENQUIRY_EVENT_PENDING: 'The date is still to come; the enquiry closes after it.',
    ENQUIRY_EVENT_PASSED: 'The booking’s date has passed, so it can no longer be cancelled here.',
    ENQUIRY_LINE_UNAVAILABLE: 'This is no longer offered.',
    EVENT_DATE_INVALID: 'Choose a date still to come.',
    PARTNER_HOURS_MISSING: 'The partner has not set visiting hours yet; they will call you.',
    SUBMERCHANT_NOT_ACTIVE: 'The partner cannot take payments yet; they will call you.',
    BOOKING_INVALID: 'That time cannot be booked; choose another.',
    enquiry_form: 'Something on the form was missing; check it and send it again.',
    enquiry_phone: 'Enter a mobile number of at least 10 digits.',
    enquiry_reason: 'Tell us in a few words why you are cancelling.',
    enquiry_slot: 'Choose one of the free times.',
    enquiry_gone: 'This enquiry or offering is no longer there.',
    DOCUMENTS_INVALID: 'Keep up to 5 of your own files on a warranty.',
    WARRANTY_VOID: 'This warranty no longer applies, so its documents cannot change.',
    // Service requests and warranty claims (warranties.md §3, §4).
    request_text: 'Describe what is wrong in 3 to 2,000 characters.',
    request_photos: 'Add up to 6 photos you took, and wait for them to upload.',
    request_photo_needed:
      'Add at least one photo of what is wrong with it, and wait for it to upload.',
    request_note: 'Tell us what is still wrong, in 3 to 2,000 characters.',
    request_void: 'This warranty no longer applies. Write to us if you think that is wrong.',
    REQUEST_OPEN: 'This warranty already has a request under way; follow it below.',
    PHOTOS_INVALID: 'Add photos you took yourself, and wait for them to upload.',
    NOT_A_REVISIT: 'This request has no revisit to book.',
    REQUEST_STATE: 'That step is not open for this request any more; refresh to see where it is.',
    NOT_PAID_WORK: 'This is a free claim; its contractor or seller answers it.',
    PACKAGE_INVALID: 'Choose one of the jobs listed for this warranty.',
    ALREADY_LISTED: 'That item is already on your list; change its quantity instead.',
    LIST_FULL: 'Your list is full; remove something first.',
    PROJECT_NOT_CONTRACTED: 'Materials are ordered only while the work is under way.',
    VARIANT_NOT_FOUND: 'That item is no longer on sale.',
    NOT_OFFERED: 'The seller no longer offers one of these items; check your list again.',
    ORDER_LINES_INVALID: 'One of the quantities is below what the seller sells; check your list.',
    SELLER_INELIGIBLE: 'This seller cannot take orders just now; choose another.',
    SUPPLIER_ADDRESS_MISSING: 'This seller cannot take orders just now; choose another.',
    TAX_RATE_MISSING: 'One of these items cannot be ordered online yet; call us.',
    SITE_NOT_FOUND: 'We could not find the site address; call us to go on.',
    DATE_INVALID: 'Choose a delivery date from today on.',
    ORDER_NOT_PAYABLE: 'This order is no longer waiting for payment.',
    ORDER_NOT_CANCELLABLE: 'This order cannot be cancelled now; call us.',
    ORDER_INVOICED: 'The seller has already invoiced this order; call us to cancel it.',
    ORDER_INVALID_STATE:
      'That step is not open for this order any more; refresh to see where it is.',
    CLAIM_WINDOW_CLOSED:
      'Damage can be reported up to 48 hours after you confirm delivery, and before the seller is paid; call us.',
    CLAIM_LINES_INVALID: 'Claim at most the quantity that was delivered.',
    CLAIM_PHOTOS_INVALID: 'Your photos could not be attached; upload them again.',
    ORDER_CLAIMED: 'A claim is already open for this order.',
    ORDER_RELEASED: 'This order has already been paid to the seller; call us.',
    // The shop's checkout and orders (marketplace-orders.md §4, §7).
    site_contact: 'Give the name of the person who takes the goods and a 10-digit mobile number.',
    OUT_OF_STOCK: 'An item sold out while you were checking out; it is marked below.',
    CART_INVALID: 'Something in your cart cannot be bought as it is; each problem is shown below.',
    CART_EMPTY: 'Your cart is empty.',
    // Samples (samples.md S2, S3, S9).
    SAMPLE_OUT_OF_STOCK: 'A sample in your box has just run out; remove it and check out again.',
    SAMPLE_PENDING:
      'A sample in your box is already in another checkout waiting for payment. Pay for that one, or wait about 30 minutes for it to lapse.',
    SAMPLE_OWN_SELLER:
      'Your box has a sample from a seller you belong to; remove it to check out. Samples are for customers of other sellers.',
    NOT_SERVICEABLE:
      'We cannot deliver something in your cart to that address yet; it is marked below.',
    PICKUP_CONTACT_MISSING: 'A seller cannot hand an item to the carrier yet; it is marked below.',
    LOGISTICS_UNAVAILABLE: 'Delivery charges are unavailable for a moment; try again shortly.',
    // Promotions (promotions.md §4 step 6, §7): one ran out between the cart and placing the order.
    PROMOTION_EXHAUSTED:
      'An offer in your cart has just run out, so it no longer applies. Nothing was taken; check the new amount below before you pay.',
    PRICE_CHANGED:
      'The price changed while you were checking out: an offer ended or ran out. Nothing was taken. Check the amount below and place the order again.',
    shop_payment_lapsed:
      'The time to pay ran out. Nothing was taken, and your items are still in your cart.',
    INTENT_PAID: 'This order has just been paid, so it was not cancelled. Refresh to see it.',
    PAYMENT_PROCESSING:
      'A payment for this order has just arrived and is being checked. Try again in a minute.',
    CHECKOUT_PAID:
      'This order is paid. Cancel a seller’s part below instead, before it is dispatched.',
    ORDER_DISPATCHED: 'It has already left the seller; return it once it arrives instead.',
    ORDER_RETURNED: 'This order already has a return or a claim.',
    RETURN_WINDOW_CLOSED:
      'The 7 days to return this order have ended; call us if something is wrong.',
    RETURN_PHOTOS_INVALID: 'Add photos you took of the goods, and wait for them to upload.',
    RETURN_PICKED_UP: 'The goods were collected, so the return goes on.',
    RETURN_QUANTITY_INVALID: 'That is more than is left to return or credit on that line.',
    RETURN_LIMIT: 'This order has had as many returns as it may; call us if something is wrong.',
    RETURN_CHANGED: 'This order’s returns changed meanwhile; look again and try once more.',
    RETURN_OPEN: 'A return or credit of this order is under way; wait for it to finish first.',
    return_reason: 'Choose why you are returning it.',
    return_text: 'Describe what is wrong in a sentence or two.',
    return_photos: 'Add between 1 and 10 photos of the goods, and wait for them to upload.',
    return_lines: 'Say how many of which item you are returning, no more than arrived.',
    address_fields:
      'Give the address with a 6-digit PIN code, and a 10-digit mobile number if you add one.',
    ADDRESS_IN_USE: 'That address is used by an open order or project, so it stays.',
    // Reviews (reviews.md §4).
    review_rating: 'Choose from 1 to 5 stars.',
    review_text: 'Keep the review under 2,000 characters.',
    review_name: 'Give the name to show with your review, 2 to 40 characters.',
    review_photos: 'That is more photos than a review takes; keep fewer.',
    REVIEW_NOT_ELIGIBLE: 'This can be reviewed once the work is done.',
    // Rating us at the final release (two-way-feedback.md F1, F3).
    feedback_rating: 'Choose from 1 to 5 stars.',
    feedback_comment: 'Keep the comment under 500 characters.',
    FEEDBACK_NOT_OPEN: 'You can rate us once the money for the work is released.',
    FEEDBACK_EXISTS: 'You have rated us for this already. Thank you.',
    PHOTO_NOT_YOURS: 'Add only photos you uploaded yourself.',
    // Support (support.md §4).
    support_subject: 'Give the request a short title, 3 to 200 characters.',
    support_message: 'Write your message, up to 4,000 characters.',
    support_score: 'Choose from 1 to 5.',
    support_comment: 'Keep the comment under 1,000 characters.',
    LINK_NOT_FOUND: 'Choose one of your own projects, jobs or orders.',
    TICKET_CLOSED: 'This request is closed. Open a new request and we will pick it up.',
    TICKET_NOT_RESOLVED: 'You can rate our help once the request is resolved.',
    ALREADY_RATED: 'You have already rated this request.',
    // Trade accounts (trade-accounts.md §4, §7).
    trade_name: 'Give the business’s legal name, as on its PAN.',
    trade_closed: 'Your trade account’s organisation is closed; write to us to open it again.',
    // Trade applications started on WhatsApp (whatsapp-onboarding.md §6.3).
    DRAFT_LINK_INVALID:
      'This link has expired or was replaced. Send TRADE on WhatsApp to get a new one.',
    DRAFT_CLAIMED: 'Someone else opened this link first. Send TRADE on WhatsApp for a new one.',
    DRAFT_NOT_FOUND: 'That WhatsApp application is no longer open; fill in the form instead.',
    DRAFT_KIND_MISMATCH: 'That WhatsApp application is not for a trade account.',
    draft_kind:
      'This link is for another kind of application; open it in the app it names on WhatsApp.',
    trade_type: 'Choose what kind of business it is.',
    trade_profession: 'Choose what the business does.',
    trade_pan: 'Give the business’s 10-character PAN, like ABCDE1234F.',
    trade_gstin: 'Give the 15-character GSTIN, or say the business is not registered for GST.',
    trade_address:
      'Give the GST registration’s address, with a two-letter state code and PIN code.',
    APPLICATION_INVALID:
      'Something does not match: the PAN must be the business’s, and the GSTIN issued on it.',
    APPLICATION_INCOMPLETE:
      'Your details are saved; we could not check all of them yet. Try again.',
    PAN_INVALID: 'The government’s records do not know that PAN; check it.',
    GSTIN_NOT_ACTIVE: 'That GSTIN is not active in the government’s records; check it.',
    PROVIDER_UNAVAILABLE: 'We cannot check PAN and GST just now; try again in a few minutes.',
    PARTY_LOCKED: 'Your application is with us; write to us to change it.',
    NETWORK_KIND_INVALID: 'Something went wrong with your trade account; refresh and try again.',
    NOT_A_MEMBER: 'You can buy only for a business you belong to.',
    BUYER_NOT_VERIFIED:
      'The business you are buying for is not verified now. Buy for yourself, or write to us.',
    // Trade points (growth.md G3, G4).
    points_whole: 'Give the points to use as a whole number.',
    POINTS_TOO_FEW: 'That is fewer points than a coupon takes; the smallest number is shown below.',
    POINTS_SHORT: 'Your business does not have that many points now; its balance is shown below.',
    REFERRAL_NOT_FOR_ORG: 'Referrals are for trade accounts; refresh and try again.',
    // Trade buying extras (trade-extras.md E1–E4).
    label_long: 'Keep the client and the project to 60 characters each.',
    PICKUP_NOT_OFFERED:
      'One of the sellers you chose to collect from no longer offers pickup for this cart; choose again.',
    PICKUP_UNAVAILABLE: 'Store pickup is unavailable for a moment; try again shortly.',
    // Shared transport (shared-transport.md S3).
    SHARED_TRIP_UNAVAILABLE:
      'One shared vehicle is no longer on offer for this order; it is shown again without it.',
    SHARED_TRIP_CHANGED:
      'The shared vehicle’s freight changed since you saw it; look at it again before you pay.',
    // Buyer-chosen transport (buyer-transport.md T11, T14).
    TRANSPORT_UNAVAILABLE:
      'The way you chose to bring a seller’s goods is no longer on offer; choose another.',
    TRANSPORT_CHANGED:
      'The price of bringing a seller’s goods changed since you saw it; look at it again before you pay.',
    TRANSPORT_INVALID: 'Choose one of the ways the seller offers for that delivery.',
    TRANSPORT_CHANGE_NOT_ALLOWED:
      'Only the supplier’s own delivery or its trucks can be swapped; a courier or a pickup cannot.',
    TRANSPORT_CHANGE_OPEN: 'A change is already waiting for the supplier; withdraw it first.',
    TRANSPORT_CHANGE_LIMIT: 'You have asked for all the changes this order allows.',
    TRANSPORT_VERSION_CHANGED: 'How this order comes changed meanwhile; look at it again.',
    TRANSPORT_CHANGE_DECIDED: 'The supplier already answered that ask.',
    PICKUP_CODE_LIMIT:
      'This order has had all its codes; write to us and we will help you collect it.',
    NOT_A_PICKUP: 'This order is delivered to you, not collected from the store.',
    MONTH_INVALID: 'Choose a month from the list.',
    statement_owners_only:
      'Only a business’s owners see its statement; choose a business you own, or ask its owner.',
    CHECKOUT_NOT_EDITABLE:
      'This order can no longer be changed: it is paid, given up, or bought in a way that cannot be changed here.',
    EDIT_INVALID:
      'Check the quantities: change at least one, keep at least one line, and use whole numbers up to 10,000.',
    NOTHING_PAID: 'There is no payment on this order to give a receipt for yet.',
    receipt_pdf_failed: 'The receipt PDF could not be made; download it again.',
    REQUEST_LIMIT:
      'You have as many product requests waiting as allowed; we will answer them soon.',
    LINK_INVALID: 'Give a link that starts with https://, or leave it empty.',
    CATEGORY_NOT_FOUND: 'Choose a category from the list, or leave it empty.',
    product_request_invalid:
      'Name the product in 3 to 120 characters; keep the details under 1,000.',
    statement_pdf_failed: 'The statement PDF could not be made; download it again.',
    DOCUMENTS_UNAVAILABLE:
      'Invoices are unavailable for a moment, so the statement is too; try again shortly.',
    reorder_name: 'Name the reorder in 1 to 60 characters.',
    reorder_schedule: 'Choose every 1 to 12 weeks, or a day of the month from 1 to 28.',
    reorder_lines: 'That order has nothing that can be reordered.',
    REORDER_INVALID: 'A reorder holds 1 to 50 different items; check what it is made from.',
    reorder_too_many:
      'That order has more than 50 different items, more than a reorder holds; put the ones you need in your cart and make the reorder from it.',
    REORDER_LIMIT: 'You have 20 reorders already; end one you no longer need first.',
    REORDER_ENDED: 'This reorder has ended; make a new one.',
    // The style quiz (style-quiz.md ST4).
    style_move: 'We could not move your quiz answers just now; try again shortly.',
    // The customer's own bookings (G1, TP-12).
    TOO_LATE_TO_CHANGE: 'It is too close to the start to change this booking here; contact us.',
    booking_time: 'Choose one of the free times.',
    CONSULT_LIMIT:
      'You have three consultations booked already; cancel one or wait until one is over.',
    booking_reason: 'Tell us in a few words why you are cancelling.',
    style_dropped:
      'Your quiz answers on this device could not be added to your account, as some photos have changed. They still order the shop on this device; retake the quiz to update your style.',
    request_document_type: 'Attach documents as PDFs under 10 MB each; add pictures as photos.',
    request_documents: 'Attach at most 10 files.',
    ATTACHMENT_NOT_YOURS: 'Attach documents or photos you uploaded yourself.',
    TOO_MANY_ATTACHMENTS: 'That is more files than a request takes; remove some and send again.',
    CART_LINEAGE_INVALID:
      'Your cart changed while it was being read. Open it again, then check out.',
    MILESTONES_STARTED: 'A milestone has started, so the basis cannot change now.',
    CONTRACT_CHANGED: 'The contract changed since; ask your contractor for a new proposal.',
    ITEM_CONTRACT_NOT_ACTIVE: 'This item-rate contract is not active.',
  },
  hi: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_form: 'यह नहीं हुआ। मशीन का पेज फिर से खोलें।',
    rental_period: 'भारतीय समय में शुरुआत और अंत दें, अंत शुरुआत के बाद।',
    rental_units: 'बताएँ कितनी यूनिट, 1 से।',
    rental_site: 'डिलीवरी के लिए साइट का पता दें।',
    rental_reason: 'कारण बताएँ, 3 से 1,000 अक्षरों में।',
    RENTALS_OFF: 'यह मालिक अभी बुकिंग नहीं लेता।',
    RENTAL_UNIT_NOT_OFFERED:
      'मालिक की इसके लिए कोई दर नहीं है। दिखाया गया घंटा, दिन या महीना चुनें।',
    RENTAL_NOTICE_TOO_SHORT:
      'यह इतनी जल्दी शुरू होता है कि मालिक तैयार नहीं कर सकता। थोड़ा बाद में शुरू करें।',
    RENTAL_TOO_LONG: 'यह मालिक की एक बार की अवधि से लंबा है। छोटी अवधि माँगें।',
    RENTAL_TOO_FAR_AHEAD: 'यह बुक करने के लिए बहुत आगे है। जल्दी की तारीखें चुनें।',
    RENTAL_OWN_EQUIPMENT: 'यह मशीन उस व्यवसाय की है जिसके आप सदस्य हैं।',
    RENTAL_UNITS_TAKEN: 'उन तारीखों के लिए इतनी यूनिट खाली नहीं हैं। कम या दूसरी तारीखें चुनें।',
    RENTAL_QUANTITY_INVALID: 'मशीन की इससे कम यूनिट हैं।',
    RENTAL_PERIOD_INVALID: 'अंत शुरुआत के बाद होना चाहिए।',
    RENTAL_HANDOVER_UNAVAILABLE: 'मालिक यह तरीका नहीं देता। दूसरा चुनें।',
    RENTAL_SITE_REQUIRED: 'डिलीवरी के लिए साइट का पता दें।',
    RENTAL_OPERATOR_UNAVAILABLE: 'इस मशीन के साथ कोई ऑपरेटर नहीं आता।',
    RENTAL_TOO_MANY_OPEN: 'आपके कई किराये प्रतीक्षा में हैं। पहले एक पूरा या रद्द करें।',
    RENTAL_WINDOW_CLOSED: 'दावे का जवाब देने का समय बीत गया।',
    // Budgets (purchasing.md §10, TD-14).
    budget_amount: 'राशि रुपयों में लिखें, जैसे 150000 या 150000.50।',
    budget_note: 'टिप्पणी 300 अक्षरों तक रखें।',
    overspend_reason: 'बताएँ कि इसकी ज़रूरत क्यों है, 3 से 300 अक्षरों में।',
    BUDGET_EXCEEDED:
      'यह खरीद अपनी साइट के एक बजट से अधिक हो जाती है। बजट से अधिक खर्च की अनुमति माँगें, या मालिक से बजट बढ़ाने को कहें।',
    BUDGET_EXISTS: 'इस साइट पर उसके लिए पहले से एक खुला बजट है। उसी बजट को बदलें।',
    BUDGET_LIMIT: 'इस साइट पर जितने खुले बजट हो सकते हैं, उतने हैं। पहले एक बंद करें।',
    BUDGET_INVALID:
      'यह बजट सहेजा नहीं जा सकता। व्यवसाय की एक खुली साइट और बिकने वाली श्रेणी चुनें।',
    BUDGET_CHANGED: 'आपके खोलने के बाद बजट बदल गया। उसे अभी की स्थिति में देखें।',
    OVERSPEND_LIMIT:
      'अतिरिक्त खर्च के बहुत से अनुरोध प्रतीक्षा में हैं। पहले एक तय करें या वापस लें।',
    OVERSPEND_OWN_REQUEST: 'अनुरोध करने वाले सदस्य के अलावा कोई और यह अतिरिक्त खर्च तय करता है।',
    OVERSPEND_NOT_YOURS: 'व्यवसाय की नीति आपको इसे तय करने के लिए नामित नहीं करती।',
    OVERSPEND_OTHER_SITE: 'आप केवल अन्य साइटों की खरीदें स्वीकृत करते हैं।',
    OVERSPEND_OVER_LIMIT: 'यह अतिरिक्त खर्च आपकी स्वीकृति सीमा से अधिक है।',
    OVERSPEND_DECIDED: 'यह अनुरोध अब प्रतीक्षा में नहीं है। इसे अभी की स्थिति में देखें।',
    BUDGET_NOT_YOURS: 'व्यवसाय की बजट सेटिंग्स आपको बजट तय करने नहीं देतीं।',
    BUDGET_OTHER_SITE: 'आप केवल दूसरी साइटों के लिए बजट तय करते हैं।',
    BUDGET_OVER_LIMIT: 'यह बजट आपकी स्वीकृति सीमा से अधिक है।',
    BUDGET_POLICY_CHANGED:
      'आपके खोलने के बाद बजट सेटिंग्स फिर से सहेजी गईं। उन्हें अभी की स्थिति में देखें।',
    BUDGET_POLICY_INVALID: 'ये बजट सेटिंग्स सहेजी नहीं जा सकतीं। हर एक में से एक चुनें।',
    OVERSPEND_REQUEST_ENDED:
      'जिस स्वीकृति अनुरोध के लिए यह है, वह अब प्रतीक्षा में या स्वीकृत नहीं है। कोई और चुनें।',
    // Purchase approvals (purchasing.md §8, TD-05).
    policy_amount: 'राशि रुपयों में लिखें, जैसे 15000 या 15000.50।',
    policy_tolerance: 'कीमत की बढ़त 0 से 100 के बीच प्रतिशत में लिखें।',
    policy_limit: 'हर सीमा रुपयों में लिखें, या किसी भी राशि के लिए खाली छोड़ें।',
    PURCHASE_APPROVAL_REQUIRED:
      'व्यवसाय की नीति इस खरीद का ऑर्डर देने से पहले स्वीकृति माँगती है। इसे खरीद के रूप में सहेजें और स्वीकृति माँगें।',
    PURCHASE_APPROVAL_PENDING:
      'यह खरीद स्वीकृति की प्रतीक्षा में है। स्वीकृत होने पर इसे लिया और ऑर्डर किया जा सकता है।',
    PURCHASE_APPROVAL_STALE:
      'जो खरीदा जा रहा है वह अब वही नहीं है जो स्वीकृत हुआ था: माल, इकाइयाँ, विक्रेता, साइट, भुगतान या कीमत बदल गई। फिर से स्वीकृति माँगें।',
    PURCHASE_APPROVAL_REVOKED:
      'जिस सदस्य ने यह खरीद स्वीकृत की थी वह अब इसे स्वीकृत नहीं कर सकता। फिर से स्वीकृति माँगें।',
    PURCHASE_APPROVAL_EXPIRED: 'इस अनुरोध का समय समाप्त हो गया। फिर से स्वीकृति माँगें।',
    PURCHASE_APPROVAL_DECIDED: 'यह अनुरोध अब प्रतीक्षा में नहीं है। इसे अभी जैसा है वैसा देखें।',
    PURCHASE_APPROVAL_NOT_NEEDED: 'व्यवसाय की नीति इस खरीद के लिए कोई स्वीकृति नहीं माँगती।',
    PURCHASE_APPROVAL_LIMIT:
      'बहुत से अनुरोध स्वीकृति की प्रतीक्षा में हैं। पहले किसी एक पर निर्णय लें या उसे वापस लें।',
    PURCHASE_APPROVAL_OWN_REQUEST: 'इस खरीद को माँगने वाले सदस्य के अलावा कोई और स्वीकृत करता है।',
    PURCHASE_APPROVAL_NOT_YOURS:
      'व्यवसाय की नीति आपको इस खरीद को स्वीकृत करने के लिए नामित नहीं करती।',
    PURCHASE_APPROVAL_OTHER_SITE: 'आप केवल अन्य साइटों की खरीद स्वीकृत करते हैं।',
    PURCHASE_APPROVAL_OVER_LIMIT: 'यह खरीद उस राशि से अधिक है जिसे आप स्वीकृत कर सकते हैं।',
    PURCHASE_POLICY_INVALID:
      'यह नीति सहेजी नहीं जा सकती। हर सदस्य का नाम एक बार दें, और केवल व्यवसाय के सदस्य और साइटें चुनें।',
    PURCHASE_POLICY_CHANGED: 'आपके खोलने के बाद नीति फिर सहेजी गई है। इसे अभी जैसी है वैसी देखें।',
    PURCHASE_NOT_BUYABLE:
      'इसकी कुछ पंक्तियाँ अभी साइट पर नहीं खरीदी जा सकतीं। उनके बिना खरीद फिर सहेजें, फिर माँगें।',
    PURCHASE_NOT_OPEN: 'इस खरीद पर अब काम नहीं हो रहा है।',
    NOTHING_TO_APPROVE: 'इसमें से अभी कुछ नहीं खरीदा जा सकता, इसलिए स्वीकृत करने को कुछ नहीं है।',
    GENERIC: 'यह काम नहीं हुआ; फिर कोशिश करें।',
    CHANNEL_REQUIRED: 'ऑर्डर, भुगतान और काम के लिए कम से कम एक माध्यम चालू रखें।',
    CONSENT_MISSING: 'पहले अपने गोपनीयता पेज पर ऑफ़र और खबरों के लिए सहमति दें।',
    CATEGORY_LOCKED: 'साइन-इन कोड और सुरक्षा अलर्ट बंद नहीं किए जा सकते।',
    form: 'फ़ॉर्म में कुछ छूट गया था; फिर से कोशिश करें।',
    CUSTOM_FIELD_INVALID:
      'काम के बारे में सवालों के कुछ जवाब सही नहीं हैं; जाँचें और फिर से कोशिश करें।',
    CUSTOM_FIELD_FORBIDDEN: 'इनमें से कुछ जवाब यहाँ नहीं बदले जा सकते।',
    CUSTOM_FIELD_LOCKED:
      'इस चरण में आपके जवाब अब नहीं बदले जा सकते। कुछ गलत हो तो हमें संदेश भेजें।',
    STEP_UP_REQUIRED: 'पहले हमारे भेजे गए कोड से पुष्टि करें।',
    STEP_UP_UNAVAILABLE: 'हम अभी आपका कोड नहीं जाँच पा रहे हैं; एक मिनट में फिर कोशिश करें।',
    ALREADY_MEMBER: 'आप पहले से उस व्यवसाय में हैं।',
    INVITATION_GONE: 'वह निमंत्रण वापस ले लिया गया या उसकी समय-सीमा खत्म हो गई।',
    TEAM_FULL: 'उस व्यवसाय में और किसी के लिए जगह नहीं है; उसके मालिक से पूछें।',
    IDENTITY_IN_USE: 'वह फ़ोन या ईमेल पहले से किसी दूसरे खाते पर है।',
    LAST_IDENTITY: 'साइन इन के लिए कम से कम एक फ़ोन या ईमेल रखें।',
    CONTACT_INVALID: 'वह फ़ोन नंबर या ईमेल पता सही नहीं है।',
    DATA_REQUEST_OPEN: 'आपका एक अनुरोध पहले से चल रहा है; नीचे देखें।',
    DATA_EXPORT_NOT_READY: 'आपका डाउनलोड अभी तैयार नहीं है; थोड़ी देर में फिर कोशिश करें।',
    // TD-06 (purchasing.md §9): व्यवसाय के खरीद आदेश।
    po_date: 'चाहने की तारीख कैलेंडर की तारीख के रूप में दें, या खाली छोड़ें।',
    po_terms: 'शर्तें और निर्देश 1,000 अक्षरों तक रखें।',
    po_reason: 'रद्द करने का कारण 3 से 500 अक्षरों में बताएँ।',
    PURCHASE_ORDER_CHANGED:
      'इस खरीद आदेश का एक नया संशोधन है। इसे अभी जैसा है वैसा देखें, फिर दोबारा कोशिश करें।',
    PURCHASE_ORDER_NOT_OPEN: 'यह खरीद आदेश रद्द है और इसमें संशोधन नहीं हो सकता।',
    PURCHASE_ORDER_DISPATCHED:
      'इसका माल रवाना हो चुका है, इसलिए अब इसमें संशोधन नहीं हो सकता। माल पहुँचने पर वापसी माँगें।',
    PURCHASE_ORDER_UNCHANGED: 'कुछ नहीं बदला, इसलिए कोई नया संशोधन नहीं सहेजा गया।',
    PURCHASE_ORDER_REVISIONS_FULL:
      'इस खरीद आदेश के उतने संशोधन हो चुके हैं जितने हो सकते हैं। इसे रद्द करें और फिर से ऑर्डर करें।',
    // TD-04 (purchasing.md §7): व्यवसाय की सहेजी गई खरीद, और व्यवसाय की चीज़ का ऑर्डर देना।
    purchase_name: 'खरीद का नाम 1 से 80 अक्षरों में दें।',
    purchase_note: 'नोट 300 अक्षरों तक रखें, और खरीद वापस भेजते समय कारण बताएँ।',
    purchase_place: 'कोई साइट चुनें, या डिलीवरी का शहर बताएँ (और 6 अंकों का पिन कोड)।',
    PURCHASE_CHANGED: 'आपके खोलने के बाद यह खरीद फिर सहेजी गई है। इसे अभी जैसी है वैसी देखें।',
    PURCHASE_NOT_HANDED: 'यह खरीद लिए जाने की प्रतीक्षा में नहीं है। इसे अभी जैसी है वैसी देखें।',
    NOTHING_TO_TAKE: 'इसकी कोई पंक्ति अभी साइट पर नहीं खरीदी जा सकती। कारण नीचे दिए हैं।',
    NOT_PREPARER: 'यह केवल वही सदस्य कर सकता है जिसने यह खरीद तैयार की है।',
    PURCHASE_LIMIT: 'व्यवसाय की बहुत सारी सहेजी गई खरीद खुली हैं। पहले एक वापस लें।',
    PURCHASE_TOO_LARGE: 'एक सहेजी गई खरीद में इतनी पंक्तियाँ नहीं आतीं।',
    PLACE_REQUIRED: 'बताएँ कि डिलीवरी कहाँ होगी: पते वाली साइट, या शहर।',
    SITE_ADDRESS_REQUIRED: 'पहले साइट को व्यवसाय का कोई पता दें।',
    CONTEXT_INVALID: 'वह साइट बंद है, या व्यवसाय की साइट नहीं है। कोई खुली साइट चुनें।',
    INSTALLATION_NOT_AT_SITE:
      'व्यवसाय की साइट के ऑर्डर के साथ इंस्टॉलेशन नहीं खरीदा जा सकता। पहले उसे कार्ट से हटाएँ।',
    NOTHING_TO_REORDER: 'उस ऑर्डर में फिर खरीदने लायक कोई सामान नहीं है।',
    BUYER_ORG_REQUIRED:
      'इस कार्ट में किसी व्यवसाय की BOQ पंक्तियाँ या साइट है। इसे कार्ट से उसी व्यवसाय के लिए खरीदें।',
    PLACE_NOT_ALLOWED:
      'आपकी भूमिका इस व्यवसाय की खरीद तैयार करती है, ऑर्डर नहीं देती। कार्ट को व्यवसाय के लिए सहेजें और ऑर्डर देने वाले सदस्य को सौंपें।',
    INVALID_TRANSITION: 'अब यह संभव नहीं है; स्थिति देखने के लिए पेज रीफ़्रेश करें।',
    erase_confirm:
      'यह पुष्टि करने के लिए बॉक्स पर टिक करें कि आप समझते हैं कि मिटाया गया डेटा वापस नहीं लाया जा सकता।',
    contact: 'अपना ईमेल पता या मोबाइल नंबर डालें।',
    code: '6 अंकों का कोड डालें।',
    issue_short: 'समस्या को एक-दो वाक्यों में बताएँ।',
    DELAY_TERMS_CHANGED: 'इस बीच शर्तें बदल गईं; उन्हें फिर से देखें।',
    DELAY_TERMS_OFF: 'इस प्रोजेक्ट पर अभी देरी की शर्तें उपलब्ध नहीं हैं।',
    DELAY_TERMS_INVALID: 'प्रस्तावित पूर्णता तिथि बीत चुकी है; अपने ठेकेदार से नई तिथि माँगें।',
    DELAY_TERMS_INVALID_STATE: 'इन शर्तों का जवाब पहले ही दिया जा चुका है।',
    HANDOVER_DONE: 'हैंडओवर हो चुका है, इसलिए देरी की शर्तें अब नहीं बदल सकतीं।',
    NOT_ASSIGNEE: 'यह प्रश्न आपके ठेकेदार की टीम के लिए है, आपके लिए नहीं।',
    RFI_CHANGED: 'आपके खोलने के बाद यह प्रश्न बदला; फिर से देखें।',
    RFI_INVALID: 'अपना उत्तर लिखें, 2,000 अक्षरों तक।',
    TRANSMITTAL_CHANGED: 'आपके खोलने के बाद यह ट्रांसमिटल बदला; फिर से देखें।',
    HOLDUP_INVALID_STATE: 'इस रुकावट का जवाब पहले ही दिया जा चुका है।',
    DELAY_NOTE_INVALID: 'कारण 10 से 500 अक्षरों में बताएँ।',
    delay_note: 'कारण 10 से 500 अक्षरों में बताएँ।',
    SNAGS_OPEN:
      'खुली कमियों की वजह से यह भुगतान रुका है। पहले उनके सुधार की पुष्टि करें, या किसी कमी को लिखकर जैसी है वैसी स्वीकार करें।',
    MILESTONE_SETTLED:
      'इस माइलस्टोन का भुगतान हो चुका है, इसलिए इस पर कमी दर्ज नहीं हो सकती। इसके बजाय हमसे मदद माँगें।',
    SNAG_NOT_YOURS: 'इस कमी को वही वापस ले सकता है जिसने इसे दर्ज किया था।',
    PHOTO_NOT_ALLOWED: 'अपनी खींची हुई तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    PROJECT_NOT_ACTIVE: 'यह प्रोजेक्ट अभी चल नहीं रहा है।',
    snag_title: 'कुछ शब्दों में बताएँ कि कमी क्या है।',
    snag_reason: 'कुछ शब्दों में बताएँ कि अभी भी क्या गलत है।',
    snag_statement:
      'अपने शब्दों में लिखें कि आप इसे जैसा है वैसा स्वीकार करते हैं (कम से कम 10 अक्षर)।',
    snag_acknowledge:
      'यह पुष्टि करने के लिए बॉक्स पर टिक करें कि इस कमी के रहते पैसा जारी किया जा सकता है।',
    cancel_reason: 'हमें बताएँ कि आप रद्द क्यों कर रहे हैं।',
    GALLERY_NOT_AVAILABLE: 'प्रोजेक्ट का अनुबंध होने के बाद ही तस्वीरें साझा की जा सकती हैं।',
    payment_unavailable: 'ऑनलाइन भुगतान अभी उपलब्ध नहीं है; भुगतान के लिए हम आपको कॉल करेंगे।',
    address: 'साइट का पता जोड़ें, 6 अंकों के PIN कोड और वहाँ मौजूद व्यक्ति के नाम के साथ।',
    scope: 'काम के बारे में थोड़ा और बताएँ (10 या अधिक अक्षर)।',
    project_photos: 'एक अनुरोध में साइट की अधिकतम 20 तस्वीरें जुड़ सकती हैं; कम रखें।',
    OTP_RATE_LIMITED: 'बहुत सारे कोड माँगे गए हैं। थोड़ी देर में फिर कोशिश करें।',
    MEDIA_QUOTA_EXCEEDED:
      'एक दिन के लिए ये बहुत सारी फ़ाइलें हैं; कल फिर कोशिश करें, या हमसे मदद माँगें।',
    MEDIA_UPLOADER_NOT_ALLOWED: 'इस तरह की फ़ाइल यहाँ नहीं जोड़ी जा सकती।',
    MEDIA_MISMATCH: 'यह फ़ाइल वैसी नहीं है जैसी होने का दावा करती है; कोई दूसरी चुनें।',
    RATE_LIMITED: 'एक साथ बहुत सारी कोशिशें हो गईं; एक मिनट रुककर फिर कोशिश करें।',
    ADULT_DECLARATION_REQUIRED:
      'यह सेवा केवल वयस्कों के लिए है। अपना खाता बनाने के लिए “मेरी उम्र 18 वर्ष या उससे अधिक है” चुनें और अपना कोड फिर से डालें।',
    OTP_INVALID: 'यह कोड सही नहीं है। इसे जाँचें और फिर कोशिश करें।',
    OTP_EXPIRED: 'इस कोड की समय-सीमा खत्म हो गई है। नया कोड माँगें।',
    OTP_LOCKED: 'बहुत सारे गलत कोड डाले गए। नया कोड माँगें।',
    OTP_DELIVERY_FAILED: 'हम अभी कोड नहीं भेज पाए; फिर कोशिश करें।',
    ADDRESS_CONTACT_REQUIRED: 'पते में साइट पर मौजूद व्यक्ति का नाम जोड़ें।',
    ADDRESS_NOT_FOUND: 'अपने पतों में से एक चुनें।',
    INVITE_NOT_YOURS:
      'यह आमंत्रण किसी और फ़ोन या ईमेल के लिए है। उसी से साइन इन करें जिस पर आपके वेंडर ने आमंत्रित किया।',
    ESCROW_OFF:
      'इस प्रोजेक्ट में आप अपने वेंडर को सीधे भुगतान करते हैं; यहाँ कुछ भुगतान नहीं होता।',
    SERVICE_UNAVAILABLE: 'हम यह सेवा अभी नहीं देते।',
    SITE_CHANGED: 'कोटेशन बनने के बाद साइट बदल गई है; आगे बढ़ने के लिए हमें कॉल करें।',
    VENDOR_AT_CAPACITY: 'यह ठेकेदार अभी और काम नहीं ले सकता; कोई दूसरा कोटेशन चुनें।',
    COMMISSION_UNSET: 'हम अभी अनुबंध नहीं बना सकते; आगे बढ़ने के लिए हमें कॉल करें।',
    CONTRACT_PDF_NOT_READY: 'अनुबंध अभी तैयार हो रहा है; एक पल में फिर कोशिश करें।',
    CONTRACT_NOT_SIGNED: 'भुगतान से पहले आप दोनों अनुबंध पर हस्ताक्षर करें।',
    SIGNATURE_DECLINED: 'यह अनुबंध अस्वीकार कर दिया गया था।',
    ESIGN_EXCLUDED:
      'इस अनुबंध पर ऑनलाइन हस्ताक्षर नहीं हो सकते; काग़ज़ पर हस्ताक्षर के लिए हमें कॉल करें।',
    ESTAMP_UNAVAILABLE: 'हम अभी अनुबंध पर स्टाम्प नहीं लगा सके; एक मिनट में फिर कोशिश करें।',
    ESTAMP_MISMATCH:
      'अनुबंध के स्टाम्प को हमें देखना होगा; हस्ताक्षर के बारे में हम आपको कॉल करेंगे।',
    PAYMENT_IN_PROGRESS: 'एक भुगतान चल रहा है; उसके पूरा होने तक रुकें।',
    PAYMENT_LAPSING: 'पिछले भुगतान का समय अभी-अभी खत्म हुआ है; एक मिनट में फिर कोशिश करें।',
    INSPECTION_FEE_NOT_PAYABLE: 'यह निरीक्षण शुल्क भुगतान के लिए बाकी नहीं है; पेज रीफ़्रेश करें।',
    APPROVAL_PENDING:
      'एक माइलस्टोन आपकी मंज़ूरी का इंतज़ार कर रहा है; पहले उसे मंज़ूर करें या कोई समस्या दर्ज करें।',
    MILESTONE_OUT_OF_ORDER: 'पहले वाला माइलस्टोन पहले आता है।',
    MILESTONE_RELEASED: 'उस माइलस्टोन का भुगतान पहले ही हो चुका है; नीचे हमें लिखें।',
    SLOT_TAKEN: 'वह समय अभी-अभी किसी और ने ले लिया; कोई दूसरा समय चुनें।',
    NOT_DELIVERED: 'अपना सामान डिलीवर होने के बाद समय चुनें।',
    JOB_NOT_SCHEDULABLE: 'इस काम का समय पहले से तय है।',
    THREAD_UNAVAILABLE: 'संदेश कुछ देर के लिए उपलब्ध नहीं हैं; फिर कोशिश करें।',
    question_empty: 'पहले उस पंक्ति के बारे में अपना सवाल लिखें।',
    QUESTIONS_CLOSED:
      'इस कोटेशन पर अब और सवाल नहीं पूछे जा सकते: इसका नया संस्करण या कोई दूसरा कोटेशन चुना गया है।',
    LINE_NOT_FOUND: 'वह पंक्ति अब कोटेशन में नहीं है; तुलना को रीफ़्रेश करें।',
    IDEMPOTENCY_KEY_REUSED: 'वह संदेश पहले ही भेजा जा चुका है; पेज रीफ़्रेश करें।',
    CONFLICT: 'इस बीच कुछ बदल गया; रीफ़्रेश करके फिर कोशिश करें।',
    PLAN_CHANGED: 'आपके देखने के बाद भुगतान योजना बदल गई है; इसे फिर से जाँचें, फिर स्वीकार करें।',
    CONTRACT_PLAN_INVALID:
      'अनुबंध तैयार होने से पहले हमारी टीम को इस प्रोजेक्ट की भुगतान योजना में बदलाव करना होगा। हमें लिखें या कॉल करें, हम इसे सुलझा देंगे।',
    BANK_TRANSFER_BELOW_MIN:
      'यह भुगतान बैंक ट्रांसफ़र की न्यूनतम राशि से कम है; इसे चेकआउट पर चुकाएँ।',
    BANK_TRANSFER_UNAVAILABLE:
      'इस ऑर्डर के लिए बैंक ट्रांसफ़र से भुगतान उपलब्ध नहीं है; इसके बजाय चेकआउट पर भुगतान करें।',
    BANK_TRANSFER_EMI:
      'बिना लागत वाली EMI योजना का भुगतान चेकआउट पर होता है, बैंक ट्रांसफ़र से नहीं।',
    DEPOSIT_UNAVAILABLE: 'इस ऑर्डर के लिए अग्रिम भुगतान उपलब्ध नहीं है; इसके बजाय पूरी रकम चुकाएँ।',
    DEPOSIT_PERCENT: 'अग्रिम का यह प्रतिशत उपलब्ध नहीं है; अग्रिम फिर से चुनें।',
    DEPOSIT_EMI: 'बिना लागत वाली EMI योजना पूरी कीमत चुकाती है; यह अग्रिम के साथ नहीं चल सकती।',
    DEPOSIT_TRADE_CREDIT: 'ट्रेड क्रेडिट पूरा ऑर्डर चुकाता है; यह अग्रिम के साथ नहीं चल सकता।',
    DEPOSIT_BANK_TRANSFER: 'अग्रिम चेकआउट पर चुकाया जाता है, बैंक ट्रांसफ़र से नहीं।',
    DEPOSIT_NOTHING:
      'इस ऑर्डर में किसी भी विक्रेता का हिस्सा अग्रिम के लिए काफ़ी बड़ा नहीं है; इसके बजाय पूरी रकम चुकाएँ।',
    BALANCE_NOT_DUE:
      'इस ऑर्डर पर अभी चुकाने के लिए कोई बकाया नहीं है; स्थिति देखने के लिए रीफ़्रेश करें।',
    BALANCE_PROCESSING:
      'इस बकाया के एक भुगतान की पुष्टि हो रही है; थोड़ा रुकें, फिर रीफ़्रेश करें।',
    DEBIT_NOTE_INVALID_STATE:
      'इस मूल्य वृद्धि को अब न चुकाया जा सकता है न अस्वीकार किया जा सकता है; स्थिति देखने के लिए रीफ़्रेश करें।',
    DEBIT_NOTE_PROCESSING:
      'इस ऑर्डर में एक भुगतान की पुष्टि हो रही है; थोड़ा रुकें, फिर रीफ़्रेश करें।',
    DEBIT_NOTE_NOT_PAYABLE:
      'यह ऑर्डर ऑनलाइन नहीं चुकाया गया था, इसलिए वृद्धि यहाँ नहीं चुकाई जा सकती; हमारी सहायता से पूछें।',
    NOT_FUNDING:
      'इस माइलस्टोन के लिए कोई भुगतान खुला नहीं है। आगे क्या है, यह अपने प्रोजेक्ट में देखें।',
    EMI_PLAN_UNKNOWN:
      'इस राशि के लिए वह EMI प्लान अभी उपलब्ध नहीं है। कोई पैसा नहीं कटा; नीचे फिर से चुनें।',
    NO_COST_EMI_UNAVAILABLE:
      'उस प्लान पर अभी नो-कॉस्ट EMI उपलब्ध नहीं है। कोई पैसा नहीं कटा; पूरा भुगतान करें या भुगतान पेज पर EMI चुनें।',
    PARTNER_PAYING:
      'आपका ऋणदाता इस माइलस्टोन का भुगतान कर रहा है। उनका ट्रांसफ़र आते ही यह भुगतान किया हुआ दिखेगा।',
    CONSENT_REQUIRED: 'ये जानकारी ऋणदाता के साथ साझा करने की सहमति देने के लिए बॉक्स पर टिक करें।',
    PHONE_REQUIRED:
      'पहले अपने खाते में मोबाइल नंबर जोड़ें और उसकी पुष्टि करें; ऋणदाता को इसकी ज़रूरत है।',
    FINANCING_UNAVAILABLE:
      'फ़ाइनेंसिंग अभी उपलब्ध नहीं है। कुछ भी नहीं भेजा गया; थोड़ी देर में फिर कोशिश करें।',
    FINANCING_OPEN: 'इस प्रोजेक्ट का एक आवेदन पहले से चल रहा है।',
    FINANCING_AMOUNT: 'प्रोजेक्ट पर बाकी भुगतान से ज़्यादा राशि न माँगें।',
    FINANCING_TENURE: 'ऋणदाता द्वारा दी जाने वाली कोई ऋण अवधि चुनें।',
    FINANCING_EXPIRED:
      'ऋणदाता के ऑफ़र की अवधि खत्म हो गई है। अगर आपको अभी भी ऋण चाहिए, तो फिर से आवेदन करें।',
    FINANCING_NOT_ACCEPTED: 'पहले अपने ऋणदाता का मंज़ूर किया गया ऋण स्वीकार करें।',
    FINANCING_INSUFFICIENT:
      'आपके ऋण की बची हुई राशि इस माइलस्टोन के लिए काफ़ी नहीं है; इसे किसी और तरीके से चुकाएँ।',
    FINANCING_IN_USE:
      'ऋणदाता इस ऋण से एक माइलस्टोन का भुगतान कर चुका है; इसे खत्म करने के लिए ऋणदाता से संपर्क करें।',
    KFS_CHANGED: 'ऋणदाता की शर्तें बदल गई हैं; स्वीकार करने से पहले उन्हें फिर से पढ़ें।',
    TRADE_ACCOUNT_UNVERIFIED: 'ट्रेड क्रेडिट केवल सत्यापित ट्रेड खाते के लिए है।',
    TRADE_CREDIT_AMOUNT: 'कम से कम ₹1 और अधिकतम ₹1 करोड़ की सीमा माँगें।',
    TRADE_CREDIT_IN_USE:
      'ऋणदाता इस क्रेडिट लाइन से ऑर्डर का भुगतान कर चुका है; इसे बंद करने के लिए ऋणदाता से संपर्क करें।',
    TRADE_CREDIT_NONE:
      'आपके व्यवसाय के पास कोई स्वीकृत क्रेडिट लाइन नहीं है। कोई पैसा नहीं कटा; किसी और तरीके से भुगतान करें या पहले आवेदन करें।',
    TRADE_CREDIT_SHORT:
      'आपके ट्रेड क्रेडिट की बची हुई राशि इस ऑर्डर के लिए काफ़ी नहीं है। कोई पैसा नहीं कटा; किसी और तरीके से भुगतान करें।',
    TRADE_CREDIT_OWNER: 'व्यवसाय के ट्रेड क्रेडिट से केवल उसके मालिक भुगतान कर सकते हैं।',
    TRADE_CREDIT_BUSINESS:
      'अपने व्यवसाय के ट्रेड क्रेडिट से भुगतान करने के लिए कार्ट में उस व्यवसाय को चुनें।',
    TRADE_CREDIT_EMI: 'ट्रेड क्रेडिट के साथ EMI प्लान नहीं लिया जा सकता; इनमें से कोई एक चुनें।',
    SUPPLIER_CREDIT_UNAVAILABLE:
      'इस सप्लायर का क्रेडिट इस ऑर्डर के लिए खुला नहीं है। कोई पैसा नहीं कटा; किसी और तरीके से भुगतान करें।',
    SUPPLIER_CREDIT_BUSINESS: 'सप्लायर के क्रेडिट पर खरीदने के लिए कार्ट में अपना व्यवसाय चुनें।',
    SUPPLIER_CREDIT_ONE_SUPPLIER:
      'सप्लायर का क्रेडिट केवल उसी के सामान का भुगतान करता है; दूसरे सप्लायरों का सामान कार्ट से हटाएँ।',
    SUPPLIER_CREDIT_NOT_WITH:
      'क्रेडिट से EMI प्लान, डिपॉज़िट, साझा वाहन, इंस्टॉलेशन, सैंपल या प्रमोशन का भुगतान नहीं होता; उसे हटाएँ या किसी और तरीके से भुगतान करें।',
    SUPPLIER_CREDIT_TERMS:
      'क्रेडिट पर ऑर्डर करने से पहले सप्लायर की क्रेडिट सीमा और दिन स्वीकार करें।',
    SUPPLIER_CREDIT_OVERDUE:
      'इस क्रेडिट का एक ऑर्डर अपनी नियत तारीख पार कर चुका है; फिर से क्रेडिट पर ऑर्डर करने से पहले सप्लायर को भुगतान करें।',
    SUPPLIER_CREDIT_OVER_LIMIT:
      'यह ऑर्डर सप्लायर के क्रेडिट में उपलब्ध राशि से ज़्यादा है। कोई पैसा नहीं कटा; सप्लायर से मंज़ूरी माँगें या किसी और तरीके से भुगतान करें।',
    SUPPLIER_CREDIT_NO_APPROVER: 'यह सप्लायर क्रेडिट सीमा से ऊपर के ऑर्डर मंज़ूर नहीं करता।',
    SUPPLIER_CREDIT_APPROVAL:
      'सप्लायर की मंज़ूरी इस ऑर्डर के लिए इस्तेमाल नहीं हो सकती: वह समाप्त हो गई या ऑर्डर बड़ा है।',
    SUPPLIER_CREDIT_ASK_OPEN:
      'एक अनुरोध पहले से सप्लायर के पास है; उसके जवाब का इंतज़ार करें या उसे वापस लें।',
    SUPPLIER_CREDIT_NOT_OVER:
      'यह ऑर्डर उपलब्ध राशि में आता है; इसे बिना मंज़ूरी के क्रेडिट पर दें।',
    SUPPLIER_CREDIT_LIMIT: 'यह राशि इस सप्लायर के एक खाते की अधिकतम सीमा से ज़्यादा है।',
    SUPPLIER_CREDIT_APPROVAL_STATE:
      'उस अनुरोध का जवाब पहले ही दिया जा चुका है या वह वापस लिया गया।',
    SUPPLIER_CREDIT_CLOSED: 'यह क्रेडिट खाता बंद है।',
    trade_credit_no_business: 'ट्रेड क्रेडिट सत्यापित ट्रेड खाते के मालिक के लिए है।',
    slot: 'काम के लिए समय चुनें।',
    reason: 'हमें बताएँ कि आप रद्द क्यों कर रहे हैं (कुछ शब्दों में)।',
    TOO_LATE_TO_CANCEL:
      'शुरू होने में 4 घंटे से कम बचे हैं, इसलिए इसे हम आपके लिए रद्द करेंगे: हमें कॉल करें।',
    JOB_NOT_CANCELLABLE:
      'यह काम अब रद्द नहीं किया जा सकता; इसे मंज़ूर करें या कोई समस्या दर्ज करें।',
    JOB_INVALID_STATE: 'इस काम के लिए अब वह कदम उपलब्ध नहीं है; स्थिति देखने के लिए रीफ़्रेश करें।',
    JOB_RELEASED: 'इस काम का भुगतान पहले ही किया जा चुका है; हमें लिखें या कॉल करें।',
    JOB_NOT_PAYABLE: 'यह बुकिंग अब भुगतान का इंतज़ार नहीं कर रही है।',
    PAYMENT_LAPSED: 'भुगतान का समय खत्म हो गया और बुक किया गया समय छोड़ दिया गया। फिर से बुक करें।',
    PACKAGE_QUOTE_EXPIRED:
      'उस कीमत की अवधि खत्म हो गई है (कीमतें 15 दिनों तक मान्य रहती हैं)। आज की कीमत के लिए फिर से शुरू करें।',
    PACKAGE_QUOTE_USED:
      'वह कीमत पहले ही बुक हो चुकी है। दूसरा काम बुक करने के लिए फिर से शुरू करें।',
    PACKAGE_QUOTE_NOT_FOUND: 'हमें वह कीमत नहीं मिली; फिर से शुरू करें।',
    PACKAGE_QUOTE_ELSEWHERE: 'वह कीमत किसी प्रोजेक्ट की है; काम बुक करने के लिए फिर से शुरू करें।',
    NOT_A_QUICK_JOB: 'यह पैकेज ऑनलाइन बुक नहीं किया जा सकता; हमसे कॉल करने को कहें।',
    SLOT_UNAVAILABLE: 'वह समय अब खाली नहीं है; कोई दूसरा चुनें।',
    START_IN_PAST: 'वह समय निकल चुका है; कोई दूसरा चुनें।',
    SITE_STATE_UNKNOWN: 'हम उस पते से राज्य नहीं पढ़ पाए; इसे जाँचें और फिर कोशिश करें।',
    VENDOR_NOT_MATCHED:
      'उस समय उस PIN कोड पर अभी कोई पेशेवर सेवा नहीं देता; कोई दूसरा समय आज़माएँ, या हमसे कॉल करने को कहें।',
    QUANTITY_OUT_OF_RANGE: 'वह मात्रा इस पैकेज की सीमा से बाहर है।',
    QUANTITY_INVALID: 'मात्रा को संख्या में दें, दशमलव के बाद अधिकतम दो अंक।',
    PACKAGE_NOT_OFFERED: 'यह पैकेज अभी उस शहर में उपलब्ध नहीं है।',
    PACKAGE_CHANGED: 'पैकेज अभी-अभी बदला है; नई कीमत के लिए फिर से शुरू करें।',
    material_quantity: 'मात्रा पूर्ण संख्या में दें।',
    wanted_by: 'डिलीवरी की तारीख चुनें, या इसे खाली छोड़ दें।',
    claim_text: 'नुकसान को एक-दो वाक्यों में बताएँ।',
    claim_photos: 'नुकसान की 1 से 10 तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    claim_photo_type: 'तस्वीरें JPEG, PNG, WebP या HEIC होनी चाहिए, हर एक 15 MB से कम।',
    MEDIA_TOO_LARGE: 'वह तस्वीर 15 MB से बड़ी है; कोई छोटी तस्वीर चुनें।',
    MEDIA_TYPE_NOT_ALLOWED: 'तस्वीरें JPEG, PNG, WebP या HEIC होनी चाहिए, हर एक 15 MB से कम।',
    UNSUPPORTED_MEDIA_TYPE: 'तस्वीरें JPEG, PNG, WebP या HEIC होनी चाहिए, हर एक 15 MB से कम।',
    LENGTH_REQUIRED: 'वह तस्वीर अपलोड नहीं हो सकी; फिर कोशिश करें।',
    UNAUTHENTICATED: 'आप साइन आउट हो गए थे; फिर से साइन इन करें और तस्वीर एक बार और जोड़ें।',
    forbidden: 'वह तस्वीर यहाँ से अपलोड नहीं हो सकी; पेज दोबारा लोड करें और फिर कोशिश करें।',
    material_minimum:
      'एक मात्रा विक्रेता की न्यूनतम बिक्री मात्रा से कम है; अपनी सूची में इसे बढ़ाएँ।',
    PAYMENTS_UNAVAILABLE: 'भुगतान कुछ देर के लिए उपलब्ध नहीं है; थोड़ी देर में फिर कोशिश करें।',
    LIST_ITEM_NOT_FOUND: 'वह चीज़ अब आपकी सूची में नहीं है; पेज रीफ़्रेश करें।',
    claim_lines: 'बताएँ कि कौन-सी चीज़ कितनी संख्या में खराब हालत में पहुँची।',
    upload_failed: 'वह तस्वीर अपलोड नहीं हो सकी; फिर कोशिश करें।',
    amc_not_offered: 'यह प्लान अभी उस पते पर उपलब्ध नहीं है। कोई दूसरा प्लान या पता चुनें।',
    amc_price_changed:
      'आपके चुनते समय प्लान की कीमत बदल गई। कोई पैसा नहीं कटा; नई कीमत देखें और फिर से खरीदें।',
    PLAN_UNAVAILABLE: 'यह प्लान अभी नहीं बेचा जा रहा है।',
    PLAN_OVERLAPS:
      'इस पते पर उन तारीखों के लिए इस सेवा का एक प्लान पहले से है। इसे “आपके AMC प्लान” में देखें।',
    PAY_WITH_PLAN:
      'इस विज़िट का भुगतान इसके AMC प्लान के साथ होता है; इसके बजाय प्लान का भुगतान करें।',
    PAY_WITH_ORDER:
      'इस इंस्टॉलेशन का भुगतान इसके ऑर्डर के साथ होता है; इसके बजाय ऑर्डर का भुगतान करें।',
    RENEWAL_EXISTS: 'इस प्लान का नवीनीकरण पहले ही हो चुका है।',
    RENEWAL_CLOSED:
      'नवीनीकरण प्लान खत्म होने से 30 दिन पहले शुरू होता है और 30 दिन बाद बंद हो जाता है।',
    NOT_RENEWABLE: 'इस प्लान का नवीनीकरण नहीं किया जा सकता।',
    NOT_CANCELLABLE: 'यह प्लान अब रद्द नहीं किया जा सकता।',
    NOT_PAYABLE: 'यह प्लान भुगतान का इंतज़ार नहीं कर रहा है।',
    NOT_YET_OPEN: 'इस विज़िट का समय अभी शुरू नहीं हुआ है; दिखाई गई तारीख से इसका समय चुनें।',
    AFTER_PLAN_END: 'प्लान के आखिरी दिन या उससे पहले का समय चुनें।',
    amc_reason: 'कुछ शब्दों में हमें बताएँ कि आप रद्द क्यों कर रहे हैं।',
    permit_paper_type:
      'कागज़ 10 MB तक की PDF, या 15 MB तक की फ़ोटो (JPEG, PNG, WebP या HEIC) होना चाहिए।',
    PERMITS_OFF: 'आपके ठेकेदार की परमिट चेकलिस्ट अभी कागज़ नहीं ले रही है।',
    PERMIT_CLOSED: 'यह परमिट अब कागज़ नहीं लेता: यह प्राधिकरण के पास है या पूरा हो चुका है।',
    PERMIT_FILE_TAKEN: 'यह फ़ाइल पहले से कहीं और इस्तेमाल हुई है। फिर से अपलोड करें।',
    PERMIT_FILES_FULL: 'इस परमिट में जितने कागज़ हो सकते हैं, उतने हैं।',
    PERMIT_FILE_UNKNOWN: 'फ़ाइल पूरी अपलोड नहीं हुई। फिर कोशिश करें।',
    warranty_document_type: 'दस्तावेज़ PDF, JPEG या PNG होने चाहिए, हर एक 10 MB से कम।',
    STAGE_DOCUMENT_REJECTED: 'वह फ़ाइल स्वीकार नहीं हुई; कोई दूसरी फ़ाइल अपलोड करें।',
    STAGE_DOCUMENTS_LIMIT: 'इस दस्तावेज़ की 10 फ़ाइलें पहले से हैं; हम पहले उनकी जाँच करेंगे।',
    STAGE_DOCUMENT_NOT_ASKED: 'यह दस्तावेज़ अब नहीं माँगा जा रहा; पेज फिर से लोड करें।',
    STAGE_DOCUMENT_FILE: 'वह फ़ाइल हम तक नहीं पहुँची; उसे फिर से अपलोड करें।',
    STAGE_MILESTONE_INVALID: 'यह दस्तावेज़ अब किसी दूसरे चरण का है; पेज फिर से लोड करें।',
    STAGE_CLOSED: 'यह काम बंद हो चुका है, इसलिए इसमें और कुछ अपलोड नहीं होगा।',
    ENQUIRY_STATE: 'यह पूछताछ आगे बढ़ चुकी है; अभी की स्थिति देखने के लिए पेज फिर से लोड करें।',
    ENQUIRY_FORBIDDEN: 'इस पूछताछ पर आप यह नहीं कर सकते।',
    ENQUIRY_VISIT_BY_OPS: 'इस लाइन की विज़िट हमारी टीम बुक करती है; हम आपको कॉल करेंगे।',
    ENQUIRY_BOOKING_OPEN: 'एक बुकिंग खुली है; इसके बजाय पूछताछ रद्द करें।',
    ENQUIRY_AMOUNT_REFUSED: 'इस बुकिंग की रकम पार्टनर तय करता है।',
    ENQUIRY_AMOUNT_REQUIRED: 'इसकी बुकिंग के लिए अभी कोई कीमत नहीं है; पार्टनर आपको रकम भेजेगा।',
    ENQUIRY_MONEY_MODE_REFUSED: 'प्रॉपर्टी की बिक्री में यहाँ कोई बुकिंग राशि नहीं ली जाती।',
    ENQUIRY_BOOKING_RELEASING:
      'पैसा अभी पार्टनर को दिया जा रहा है, इसलिए बुकिंग अब यहाँ रद्द नहीं हो सकती।',
    ENQUIRY_EVENT_PENDING: 'तारीख अभी आनी है; पूछताछ उसके बाद बंद होगी।',
    ENQUIRY_EVENT_PASSED: 'बुकिंग की तारीख बीत चुकी है, इसलिए इसे अब यहाँ रद्द नहीं किया जा सकता।',
    ENQUIRY_LINE_UNAVAILABLE: 'यह अब उपलब्ध नहीं है।',
    EVENT_DATE_INVALID: 'आने वाली कोई तारीख चुनें।',
    PARTNER_HOURS_MISSING: 'पार्टनर ने अभी विज़िट का समय तय नहीं किया है; वे आपको कॉल करेंगे।',
    SUBMERCHANT_NOT_ACTIVE: 'पार्टनर अभी भुगतान नहीं ले सकता; वे आपको कॉल करेंगे।',
    BOOKING_INVALID: 'वह समय बुक नहीं हो सकता; कोई दूसरा चुनें।',
    enquiry_form: 'फ़ॉर्म में कुछ छूट गया था; जाँचकर फिर से भेजें।',
    enquiry_phone: 'कम से कम 10 अंकों का मोबाइल नंबर डालें।',
    enquiry_reason: 'कुछ शब्दों में हमें बताएँ कि आप रद्द क्यों कर रहे हैं।',
    enquiry_slot: 'खाली समय में से एक चुनें।',
    enquiry_gone: 'यह पूछताछ या ऑफ़र अब मौजूद नहीं है।',
    DOCUMENTS_INVALID: 'एक वारंटी पर अपनी अधिकतम 5 फ़ाइलें रखें।',
    WARRANTY_VOID: 'यह वारंटी अब लागू नहीं है, इसलिए इसके दस्तावेज़ बदले नहीं जा सकते।',
    request_text: '3 से 2,000 अक्षरों में बताएँ कि क्या गलत है।',
    request_photos: 'अपनी खींची हुई अधिकतम 6 तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    request_photo_needed: 'जो गलत है उसकी कम से कम एक तस्वीर जोड़ें, और उसके अपलोड होने तक रुकें।',
    request_note: '3 से 2,000 अक्षरों में हमें बताएँ कि अभी भी क्या गलत है।',
    request_void: 'यह वारंटी अब लागू नहीं है। अगर आपको लगता है कि यह गलत है, तो हमें लिखें।',
    REQUEST_OPEN: 'इस वारंटी पर एक अनुरोध पहले से चल रहा है; उसे नीचे देखें।',
    PHOTOS_INVALID: 'अपनी खींची हुई तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    NOT_A_REVISIT: 'इस अनुरोध के लिए बुक करने को कोई दोबारा विज़िट नहीं है।',
    REQUEST_STATE: 'इस अनुरोध के लिए अब वह कदम उपलब्ध नहीं है; स्थिति देखने के लिए रीफ़्रेश करें।',
    NOT_PAID_WORK: 'यह एक मुफ़्त दावा है; इसका जवाब इसके ठेकेदार या विक्रेता देंगे।',
    PACKAGE_INVALID: 'इस वारंटी के लिए दिए गए कामों में से एक चुनें।',
    ALREADY_LISTED: 'वह चीज़ पहले से आपकी सूची में है; इसके बजाय उसकी मात्रा बदलें।',
    LIST_FULL: 'आपकी सूची भर गई है; पहले कुछ हटाएँ।',
    PROJECT_NOT_CONTRACTED: 'सामग्री का ऑर्डर केवल काम चलते समय ही दिया जा सकता है।',
    VARIANT_NOT_FOUND: 'वह चीज़ अब बिक्री पर नहीं है।',
    NOT_OFFERED: 'विक्रेता अब इनमें से एक चीज़ नहीं बेचता; अपनी सूची फिर से जाँचें।',
    ORDER_LINES_INVALID: 'एक मात्रा विक्रेता की न्यूनतम बिक्री मात्रा से कम है; अपनी सूची जाँचें।',
    SELLER_INELIGIBLE: 'यह विक्रेता अभी ऑर्डर नहीं ले सकता; कोई दूसरा चुनें।',
    SUPPLIER_ADDRESS_MISSING: 'यह विक्रेता अभी ऑर्डर नहीं ले सकता; कोई दूसरा चुनें।',
    TAX_RATE_MISSING: 'इनमें से एक चीज़ अभी ऑनलाइन ऑर्डर नहीं की जा सकती; हमें कॉल करें।',
    SITE_NOT_FOUND: 'हमें साइट का पता नहीं मिला; आगे बढ़ने के लिए हमें कॉल करें।',
    DATE_INVALID: 'आज या उसके बाद की डिलीवरी तारीख चुनें।',
    ORDER_NOT_PAYABLE: 'यह ऑर्डर अब भुगतान का इंतज़ार नहीं कर रहा है।',
    ORDER_NOT_CANCELLABLE: 'यह ऑर्डर अब रद्द नहीं किया जा सकता; हमें कॉल करें।',
    ORDER_INVOICED:
      'विक्रेता इस ऑर्डर का इनवॉइस पहले ही बना चुका है; इसे रद्द करने के लिए हमें कॉल करें।',
    ORDER_INVALID_STATE:
      'इस ऑर्डर के लिए अब वह कदम उपलब्ध नहीं है; स्थिति देखने के लिए रीफ़्रेश करें।',
    CLAIM_WINDOW_CLOSED:
      'नुकसान की शिकायत डिलीवरी की पुष्टि के 48 घंटे के अंदर और विक्रेता को भुगतान होने से पहले की जा सकती है; हमें कॉल करें।',
    CLAIM_LINES_INVALID: 'डिलीवर हुई मात्रा से ज़्यादा का दावा न करें।',
    CLAIM_PHOTOS_INVALID: 'आपकी तस्वीरें नहीं जुड़ सकीं; उन्हें फिर से अपलोड करें।',
    ORDER_CLAIMED: 'इस ऑर्डर पर एक दावा पहले से खुला है।',
    ORDER_RELEASED: 'इस ऑर्डर का भुगतान विक्रेता को पहले ही हो चुका है; हमें कॉल करें।',
    site_contact: 'सामान लेने वाले व्यक्ति का नाम और 10 अंकों का मोबाइल नंबर दें।',
    OUT_OF_STOCK: 'आपके चेकआउट करते समय एक चीज़ बिक गई; उसे नीचे चिह्नित किया गया है।',
    CART_INVALID:
      'आपकी कार्ट में कुछ चीज़ें इस रूप में नहीं खरीदी जा सकतीं; हर समस्या नीचे दिखाई गई है।',
    CART_EMPTY: 'आपकी कार्ट खाली है।',
    SAMPLE_OUT_OF_STOCK:
      'आपके बॉक्स का एक सैंपल अभी-अभी खत्म हो गया है; उसे हटाएँ और फिर से चेकआउट करें।',
    SAMPLE_PENDING:
      'आपके बॉक्स का एक सैंपल पहले से किसी दूसरे चेकआउट में भुगतान का इंतज़ार कर रहा है। उसका भुगतान करें, या उसके रद्द होने के लिए लगभग 30 मिनट रुकें।',
    SAMPLE_OWN_SELLER:
      'आपके बॉक्स में उस विक्रेता का सैंपल है जिससे आप जुड़े हैं; चेकआउट करने के लिए उसे हटाएँ। सैंपल दूसरे विक्रेताओं के ग्राहकों के लिए हैं।',
    NOT_SERVICEABLE:
      'आपकी कार्ट की एक चीज़ हम अभी उस पते पर नहीं पहुँचा सकते; उसे नीचे चिह्नित किया गया है।',
    PICKUP_CONTACT_MISSING:
      'एक विक्रेता अभी कूरियर को चीज़ नहीं सौंप सकता; उसे नीचे चिह्नित किया गया है।',
    LOGISTICS_UNAVAILABLE:
      'डिलीवरी शुल्क कुछ देर के लिए उपलब्ध नहीं है; थोड़ी देर में फिर कोशिश करें।',
    PROMOTION_EXHAUSTED:
      'आपकी कार्ट का एक ऑफ़र अभी-अभी खत्म हो गया है, इसलिए अब यह लागू नहीं होता। कोई पैसा नहीं कटा; भुगतान से पहले नीचे नई राशि देखें।',
    PRICE_CHANGED:
      'आपके चेकआउट करते समय कीमत बदल गई: कोई ऑफ़र खत्म हो गया। कोई पैसा नहीं कटा। नीचे राशि देखें और फिर से ऑर्डर दें।',
    shop_payment_lapsed:
      'भुगतान का समय खत्म हो गया। कोई पैसा नहीं कटा, और आपकी चीज़ें अभी भी आपकी कार्ट में हैं।',
    INTENT_PAID:
      'इस ऑर्डर का भुगतान अभी-अभी हो गया है, इसलिए इसे रद्द नहीं किया गया। देखने के लिए रिफ़्रेश करें।',
    PAYMENT_PROCESSING:
      'इस ऑर्डर का भुगतान अभी-अभी आया है और उसकी जाँच हो रही है। एक मिनट बाद फिर कोशिश करें।',
    CHECKOUT_PAID:
      'इस ऑर्डर का भुगतान हो चुका है। इसके बजाय नीचे विक्रेता का हिस्सा, भेजे जाने से पहले, रद्द करें।',
    ORDER_DISPATCHED: 'यह विक्रेता के पास से निकल चुका है; इसके बजाय पहुँचने के बाद इसे वापस करें।',
    ORDER_RETURNED: 'इस ऑर्डर पर पहले से वापसी या दावा है।',
    RETURN_WINDOW_CLOSED:
      'इस ऑर्डर को वापस करने के 7 दिन खत्म हो गए हैं; अगर कुछ गलत है तो हमें कॉल करें।',
    RETURN_PHOTOS_INVALID: 'सामान की अपनी खींची हुई तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    RETURN_PICKED_UP: 'सामान ले जाया जा चुका है, इसलिए वापसी जारी रहेगी।',
    RETURN_QUANTITY_INVALID: 'यह उस लाइन पर वापसी या क्रेडिट के लिए बची मात्रा से ज़्यादा है।',
    RETURN_LIMIT: 'इस ऑर्डर पर जितनी वापसी हो सकती थीं, हो चुकी हैं; कुछ गलत हो तो हमें कॉल करें।',
    RETURN_CHANGED: 'इसी बीच इस ऑर्डर की वापसी बदल गई; फिर से देखें और दोबारा कोशिश करें।',
    RETURN_OPEN: 'इस ऑर्डर की एक वापसी या क्रेडिट चल रही है; पहले उसके पूरा होने तक रुकें।',
    return_reason: 'चुनें कि आप इसे क्यों वापस कर रहे हैं।',
    return_text: 'एक-दो वाक्यों में बताएँ कि क्या गलत है।',
    return_photos: 'सामान की 1 से 10 तस्वीरें जोड़ें, और उनके अपलोड होने तक रुकें।',
    return_lines:
      'बताएँ कि आप कौन-सी चीज़ कितनी संख्या में वापस कर रहे हैं, जितनी पहुँची उससे ज़्यादा नहीं।',
    address_fields:
      '6 अंकों के PIN कोड के साथ पता दें, और अगर मोबाइल नंबर जोड़ते हैं तो वह 10 अंकों का हो।',
    ADDRESS_IN_USE:
      'वह पता किसी खुले ऑर्डर या प्रोजेक्ट में इस्तेमाल हो रहा है, इसलिए वह बना रहेगा।',
    review_rating: '1 से 5 स्टार में से चुनें।',
    review_text: 'समीक्षा 2,000 अक्षरों से कम रखें।',
    review_name: 'अपनी समीक्षा के साथ दिखाने के लिए नाम दें, 2 से 40 अक्षर।',
    review_photos: 'एक समीक्षा में इतनी तस्वीरें नहीं जुड़ सकतीं; कम रखें।',
    REVIEW_NOT_ELIGIBLE: 'काम पूरा होने के बाद ही इसकी समीक्षा की जा सकती है।',
    feedback_rating: '1 से 5 स्टार में से चुनें।',
    feedback_comment: 'टिप्पणी 500 अक्षरों से कम रखें।',
    FEEDBACK_NOT_OPEN: 'काम का पैसा जारी होने के बाद आप हमें रेटिंग दे सकते हैं।',
    FEEDBACK_EXISTS: 'आप इसके लिए हमें पहले ही रेटिंग दे चुके हैं। धन्यवाद।',
    PHOTO_NOT_YOURS: 'केवल वही तस्वीरें जोड़ें जो आपने खुद अपलोड की हैं।',
    support_subject: 'अनुरोध को एक छोटा शीर्षक दें, 3 से 200 अक्षर।',
    support_message: 'अपना संदेश लिखें, अधिकतम 4,000 अक्षर।',
    support_score: '1 से 5 में से चुनें।',
    support_comment: 'टिप्पणी 1,000 अक्षरों से कम रखें।',
    LINK_NOT_FOUND: 'अपने प्रोजेक्ट, काम या ऑर्डर में से एक चुनें।',
    TICKET_CLOSED: 'यह अनुरोध बंद हो गया है। नया अनुरोध खोलें, हम उस पर काम करेंगे।',
    TICKET_NOT_RESOLVED: 'अनुरोध का समाधान होने के बाद आप हमारी मदद को रेटिंग दे सकते हैं।',
    ALREADY_RATED: 'आप इस अनुरोध को पहले ही रेटिंग दे चुके हैं।',
    trade_name: 'व्यवसाय का कानूनी नाम दें, जैसा उसके PAN पर है।',
    trade_closed: 'आपके ट्रेड खाते की संस्था बंद है; इसे फिर से खुलवाने के लिए हमें लिखें।',
    DRAFT_LINK_INVALID:
      'इस लिंक की समय-सीमा खत्म हो गई है या इसे बदल दिया गया है। नया लिंक पाने के लिए WhatsApp पर TRADE भेजें।',
    DRAFT_CLAIMED: 'यह लिंक किसी और ने पहले खोल लिया। नए लिंक के लिए WhatsApp पर TRADE भेजें।',
    DRAFT_NOT_FOUND: 'वह WhatsApp आवेदन अब खुला नहीं है; इसके बजाय फ़ॉर्म भरें।',
    DRAFT_KIND_MISMATCH: 'वह WhatsApp आवेदन ट्रेड खाते के लिए नहीं है।',
    draft_kind:
      'यह लिंक किसी दूसरी तरह के आवेदन के लिए है; इसे उसी ऐप में खोलें जिसका नाम WhatsApp पर बताया गया है।',
    trade_type: 'चुनें कि यह किस तरह का व्यवसाय है।',
    trade_profession: 'चुनें कि व्यवसाय क्या काम करता है।',
    trade_pan: 'व्यवसाय का 10 अक्षरों का PAN दें, जैसे ABCDE1234F।',
    trade_gstin: '15 अक्षरों का GSTIN दें, या बताएँ कि व्यवसाय GST के लिए पंजीकृत नहीं है।',
    trade_address: 'GST पंजीकरण का पता दें, दो अक्षरों के राज्य कोड और PIN कोड के साथ।',
    APPLICATION_INVALID:
      'कुछ मेल नहीं खा रहा: PAN व्यवसाय का होना चाहिए, और GSTIN उसी PAN पर जारी हुआ होना चाहिए।',
    APPLICATION_INCOMPLETE:
      'आपकी जानकारी सहेज ली गई है; हम अभी तक सब कुछ नहीं जाँच पाए। फिर कोशिश करें।',
    PAN_INVALID: 'सरकारी रिकॉर्ड में वह PAN नहीं है; इसे जाँचें।',
    GSTIN_NOT_ACTIVE: 'सरकारी रिकॉर्ड में वह GSTIN सक्रिय नहीं है; इसे जाँचें।',
    PROVIDER_UNAVAILABLE: 'हम अभी PAN और GST नहीं जाँच पा रहे हैं; कुछ मिनट में फिर कोशिश करें।',
    PARTY_LOCKED: 'आपका आवेदन हमारे पास है; इसे बदलने के लिए हमें लिखें।',
    NETWORK_KIND_INVALID: 'आपके ट्रेड खाते में कुछ गड़बड़ हो गई; रीफ़्रेश करके फिर कोशिश करें।',
    NOT_A_MEMBER: 'आप केवल उसी व्यवसाय के लिए खरीद सकते हैं जिससे आप जुड़े हैं।',
    BUYER_NOT_VERIFIED:
      'जिस व्यवसाय के लिए आप खरीद रहे हैं, वह अभी सत्यापित नहीं है। अपने लिए खरीदें, या हमें लिखें।',
    points_whole: 'इस्तेमाल करने वाले पॉइंट पूर्ण संख्या में दें।',
    POINTS_TOO_FEW: 'एक कूपन के लिए इतने पॉइंट कम हैं; सबसे कम संख्या नीचे दिखाई गई है।',
    POINTS_SHORT: 'आपके व्यवसाय के पास अभी इतने पॉइंट नहीं हैं; उसका बैलेंस नीचे दिखाया गया है।',
    REFERRAL_NOT_FOR_ORG: 'रेफ़रल ट्रेड खातों के लिए हैं; रीफ़्रेश करके फिर कोशिश करें।',
    label_long: 'क्लाइंट और प्रोजेक्ट, दोनों 60-60 अक्षरों के अंदर रखें।',
    PICKUP_NOT_OFFERED:
      'जिन विक्रेताओं से आपने सामान खुद लेने का चुना था, उनमें से एक अब इस कार्ट के लिए पिकअप नहीं देता; फिर से चुनें।',
    PICKUP_UNAVAILABLE: 'स्टोर पिकअप कुछ देर के लिए उपलब्ध नहीं है; थोड़ी देर में फिर कोशिश करें।',
    SHARED_TRIP_UNAVAILABLE:
      'इस ऑर्डर के लिए एक साझा गाड़ी अब उपलब्ध नहीं है; इसे उसके बिना फिर से दिखाया गया है।',
    SHARED_TRIP_CHANGED:
      'आपके देखने के बाद साझा गाड़ी का भाड़ा बदल गया; भुगतान से पहले इसे फिर देखें।',
    TRANSPORT_UNAVAILABLE:
      'विक्रेता का सामान लाने का आपका चुना तरीका अब उपलब्ध नहीं है; दूसरा चुनें।',
    TRANSPORT_CHANGED:
      'आपके देखने के बाद विक्रेता का सामान लाने की कीमत बदल गई; भुगतान से पहले इसे फिर देखें।',
    TRANSPORT_INVALID: 'उस डिलीवरी के लिए विक्रेता के दिए तरीकों में से एक चुनें।',
    TRANSPORT_CHANGE_NOT_ALLOWED:
      'सिर्फ़ विक्रेता की अपनी डिलीवरी या उसके ट्रक बदले जा सकते हैं; कूरियर या पिकअप नहीं।',
    TRANSPORT_CHANGE_OPEN:
      'एक बदलाव पहले से विक्रेता के जवाब का इंतज़ार कर रहा है; पहले उसे वापस लें।',
    TRANSPORT_CHANGE_LIMIT: 'इस ऑर्डर में जितने बदलाव माँगे जा सकते हैं, आप माँग चुके हैं।',
    TRANSPORT_VERSION_CHANGED: 'इस बीच यह ऑर्डर कैसे आएगा, यह बदल गया; इसे फिर देखें।',
    TRANSPORT_CHANGE_DECIDED: 'विक्रेता उस अनुरोध का जवाब पहले ही दे चुका है।',
    PICKUP_CODE_LIMIT:
      'इस ऑर्डर के सारे कोड इस्तेमाल हो चुके हैं; हमें लिखें, हम इसे लेने में आपकी मदद करेंगे।',
    NOT_A_PICKUP: 'यह ऑर्डर आपके पास डिलीवर किया जाता है, स्टोर से लिया नहीं जाता।',
    MONTH_INVALID: 'सूची से एक महीना चुनें।',
    statement_owners_only:
      'व्यवसाय का स्टेटमेंट केवल उसके मालिक देख सकते हैं; ऐसा व्यवसाय चुनें जिसके आप मालिक हैं, या उसके मालिक से पूछें।',
    CHECKOUT_NOT_EDITABLE:
      'यह ऑर्डर अब बदला नहीं जा सकता: इसका भुगतान हो चुका है, इसे छोड़ दिया गया है, या यह ऐसे खरीदा गया है जिसे यहाँ नहीं बदला जा सकता।',
    EDIT_INVALID:
      'मात्राएँ जाँचें: कम से कम एक बदलें, कम से कम एक लाइन रखें, और 10,000 तक की पूरी संख्याएँ लिखें।',
    NOTHING_PAID: 'इस ऑर्डर पर अभी कोई भुगतान नहीं है जिसकी रसीद दी जा सके।',
    receipt_pdf_failed: 'रसीद की PDF नहीं बन सकी; इसे फिर से डाउनलोड करें।',
    REQUEST_LIMIT:
      'आपके उतने प्रोडक्ट अनुरोध पहले से इंतज़ार में हैं जितने की अनुमति है; हम जल्द जवाब देंगे।',
    LINK_INVALID: 'https:// से शुरू होने वाला लिंक दें, या इसे खाली छोड़ दें।',
    CATEGORY_NOT_FOUND: 'सूची से कोई कैटेगरी चुनें, या इसे खाली छोड़ दें।',
    product_request_invalid: 'प्रोडक्ट का नाम 3 से 120 अक्षरों में लिखें; विवरण 1,000 से कम रखें।',
    statement_pdf_failed: 'स्टेटमेंट की PDF नहीं बन सकी; इसे फिर से डाउनलोड करें।',
    DOCUMENTS_UNAVAILABLE:
      'इनवॉइस कुछ देर के लिए उपलब्ध नहीं हैं, इसलिए स्टेटमेंट भी नहीं है; थोड़ी देर में फिर कोशिश करें।',
    reorder_name: 'रीऑर्डर को 1 से 60 अक्षरों में नाम दें।',
    reorder_schedule: 'हर 1 से 12 हफ़्ते चुनें, या महीने का 1 से 28 तक का कोई दिन चुनें।',
    reorder_lines: 'उस ऑर्डर में ऐसा कुछ नहीं है जिसे दोबारा मँगाया जा सके।',
    REORDER_INVALID: 'एक रीऑर्डर में 1 से 50 अलग-अलग चीज़ें होती हैं; जाँचें कि यह किससे बना है।',
    reorder_too_many:
      'उस ऑर्डर में 50 से ज़्यादा अलग-अलग चीज़ें हैं, जो एक रीऑर्डर की सीमा से ज़्यादा है; ज़रूरी चीज़ें अपनी कार्ट में डालें और उसी से रीऑर्डर बनाएँ।',
    REORDER_LIMIT:
      'आपके पास पहले से 20 रीऑर्डर हैं; पहले कोई ऐसा रीऑर्डर खत्म करें जिसकी अब ज़रूरत नहीं है।',
    REORDER_ENDED: 'यह रीऑर्डर खत्म हो चुका है; नया बनाएँ।',
    style_move: 'हम अभी आपके क्विज़ के जवाब नहीं ले जा सके; थोड़ी देर में फिर कोशिश करें।',
    TOO_LATE_TO_CHANGE:
      'शुरुआत का समय बहुत पास है, इसलिए यह बुकिंग यहाँ नहीं बदली जा सकती; हमसे संपर्क करें।',
    booking_time: 'खाली समयों में से कोई एक चुनें।',
    CONSULT_LIMIT:
      'आपके तीन परामर्श पहले से बुक हैं; एक रद्द करें या किसी एक के ख़त्म होने तक रुकें।',
    booking_reason: 'कुछ शब्दों में बताएँ कि आप क्यों रद्द कर रहे हैं।',
    style_dropped:
      'इस डिवाइस पर आपके क्विज़ के जवाब आपके खाते में नहीं जोड़े जा सके, क्योंकि कुछ तस्वीरें बदल गई हैं। इस डिवाइस पर दुकान अब भी उन्हीं के अनुसार सजती है; अपनी शैली अपडेट करने के लिए क्विज़ फिर से दें।',
    request_document_type:
      'दस्तावेज़ PDF के रूप में जोड़ें, हर एक 10 MB से कम; तस्वीरें फ़ोटो के रूप में जोड़ें।',
    request_documents: 'अधिकतम 10 फ़ाइलें जोड़ें।',
    ATTACHMENT_NOT_YOURS: 'वही दस्तावेज़ या फ़ोटो जोड़ें जो आपने खुद अपलोड किए हैं।',
    TOO_MANY_ATTACHMENTS: 'किसी अनुरोध में इतनी फ़ाइलें नहीं जुड़ सकतीं; कुछ हटाकर फिर भेजें।',
    CART_LINEAGE_INVALID: 'पढ़ते समय आपकी कार्ट बदल गई। उसे फिर से खोलें, फिर चेकआउट करें।',
    MILESTONES_STARTED: 'एक माइलस्टोन शुरू हो चुका है, इसलिए आधार अब नहीं बदल सकता।',
    CONTRACT_CHANGED: 'अनुबंध बदल गया है; ठेकेदार से नया प्रस्ताव माँगें।',
    ITEM_CONTRACT_NOT_ACTIVE: 'यह आइटम-दर अनुबंध सक्रिय नहीं है।',
  },
  kn: {
    // Hiring a machine (equipment-rental.md, TX-06).
    rental_form: 'ಅದು ಆಗಲಿಲ್ಲ. ಯಂತ್ರದ ಪುಟವನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ.',
    rental_period: 'ಭಾರತೀಯ ಸಮಯದಲ್ಲಿ ಆರಂಭ ಮತ್ತು ಅಂತ್ಯ ನೀಡಿ, ಅಂತ್ಯ ಆರಂಭದ ನಂತರ.',
    rental_units: 'ಎಷ್ಟು ಯೂನಿಟ್‌ಗಳು ಎಂದು ಹೇಳಿ, 1 ರಿಂದ.',
    rental_site: 'ಡೆಲಿವರಿಗಾಗಿ ಸೈಟ್ ವಿಳಾಸ ನೀಡಿ.',
    rental_reason: 'ಕಾರಣ ತಿಳಿಸಿ, 3 ರಿಂದ 1,000 ಅಕ್ಷರಗಳಲ್ಲಿ.',
    RENTALS_OFF: 'ಈ ಮಾಲೀಕರು ಈಗ ಬುಕಿಂಗ್ ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ.',
    RENTAL_UNIT_NOT_OFFERED: 'ಮಾಲೀಕರಿಗೆ ಅದಕ್ಕೆ ದರವಿಲ್ಲ. ತೋರಿಸಿದ ಗಂಟೆ, ದಿನ ಅಥವಾ ತಿಂಗಳು ಆಯ್ಕೆಮಾಡಿ.',
    RENTAL_NOTICE_TOO_SHORT:
      'ಮಾಲೀಕರು ಸಿದ್ಧಪಡಿಸಲು ಇದು ತುಂಬಾ ಬೇಗ ಆರಂಭವಾಗುತ್ತದೆ. ಸ್ವಲ್ಪ ತಡವಾಗಿ ಆರಂಭಿಸಿ.',
    RENTAL_TOO_LONG: 'ಇದು ಮಾಲೀಕರು ಒಮ್ಮೆಗೆ ಬಾಡಿಗೆ ನೀಡುವುದಕ್ಕಿಂತ ದೀರ್ಘ. ಕಡಿಮೆ ಅವಧಿ ಕೇಳಿ.',
    RENTAL_TOO_FAR_AHEAD: 'ಬುಕ್ ಮಾಡಲು ಇದು ತುಂಬಾ ಮುಂದಿದೆ. ಬೇಗನೆಯ ದಿನಾಂಕಗಳನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
    RENTAL_OWN_EQUIPMENT: 'ಈ ಯಂತ್ರ ನೀವು ಸದಸ್ಯರಾಗಿರುವ ವ್ಯವಹಾರಕ್ಕೆ ಸೇರಿದೆ.',
    RENTAL_UNITS_TAKEN:
      'ಆ ದಿನಾಂಕಗಳಿಗೆ ಅಷ್ಟು ಯೂನಿಟ್‌ಗಳು ಖಾಲಿ ಇಲ್ಲ. ಕಡಿಮೆ ಅಥವಾ ಬೇರೆ ದಿನಾಂಕಗಳನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
    RENTAL_QUANTITY_INVALID: 'ಯಂತ್ರಕ್ಕೆ ಅದಕ್ಕಿಂತ ಕಡಿಮೆ ಯೂನಿಟ್‌ಗಳಿವೆ.',
    RENTAL_PERIOD_INVALID: 'ಅಂತ್ಯ ಆರಂಭದ ನಂತರ ಬರಬೇಕು.',
    RENTAL_HANDOVER_UNAVAILABLE: 'ಮಾಲೀಕರು ಆ ಹಸ್ತಾಂತರ ನೀಡುವುದಿಲ್ಲ. ಇನ್ನೊಂದನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
    RENTAL_SITE_REQUIRED: 'ಡೆಲಿವರಿಗಾಗಿ ಸೈಟ್ ವಿಳಾಸ ನೀಡಿ.',
    RENTAL_OPERATOR_UNAVAILABLE: 'ಈ ಯಂತ್ರದೊಂದಿಗೆ ಯಾವುದೇ ಆಪರೇಟರ್ ಬರುವುದಿಲ್ಲ.',
    RENTAL_TOO_MANY_OPEN: 'ನಿಮ್ಮ ಹಲವು ಬಾಡಿಗೆಗಳು ಕಾಯುತ್ತಿವೆ. ಮೊದಲು ಒಂದನ್ನು ಮುಗಿಸಿ ಅಥವಾ ರದ್ದುಮಾಡಿ.',
    RENTAL_WINDOW_CLOSED: 'ಕ್ಲೇಮ್‌ಗೆ ಉತ್ತರಿಸುವ ಸಮಯ ಮುಗಿದಿದೆ.',
    // Budgets (purchasing.md §10, TD-14).
    budget_amount: 'ಮೊತ್ತವನ್ನು ರೂಪಾಯಿಗಳಲ್ಲಿ ಬರೆಯಿರಿ, ಉದಾಹರಣೆಗೆ 150000 ಅಥವಾ 150000.50.',
    budget_note: 'ಟಿಪ್ಪಣಿಯನ್ನು 300 ಅಕ್ಷರಗಳ ಒಳಗೆ ಇರಿಸಿ.',
    overspend_reason: 'ಇದು ಏಕೆ ಬೇಕು ಎಂದು 3 ರಿಂದ 300 ಅಕ್ಷರಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    BUDGET_EXCEEDED:
      'ಈ ಖರೀದಿ ತನ್ನ ಸೈಟ್‌ನ ಒಂದು ಬಜೆಟ್ ಅನ್ನು ಮೀರುತ್ತದೆ. ಬಜೆಟ್ ಮೀರಿ ಖರ್ಚು ಮಾಡಲು ಕೇಳಿ, ಅಥವಾ ಬಜೆಟ್ ಹೆಚ್ಚಿಸಲು ಮಾಲೀಕರನ್ನು ಕೇಳಿ.',
    BUDGET_EXISTS: 'ಈ ಸೈಟ್‌ಗೆ ಅದಕ್ಕಾಗಿ ಈಗಾಗಲೇ ತೆರೆದ ಬಜೆಟ್ ಇದೆ. ಆ ಬಜೆಟ್ ಅನ್ನೇ ಬದಲಿಸಿ.',
    BUDGET_LIMIT: 'ಈ ಸೈಟ್‌ಗೆ ಅನುಮತಿಸಿದಷ್ಟು ತೆರೆದ ಬಜೆಟ್‌ಗಳಿವೆ. ಮೊದಲು ಒಂದನ್ನು ಮುಚ್ಚಿ.',
    BUDGET_INVALID:
      'ಈ ಬಜೆಟ್ ಉಳಿಸಲಾಗುವುದಿಲ್ಲ. ವ್ಯವಹಾರದ ತೆರೆದ ಸೈಟ್ ಮತ್ತು ಮಾರಾಟವಾಗುವ ವರ್ಗವನ್ನು ಆರಿಸಿ.',
    BUDGET_CHANGED: 'ನೀವು ತೆರೆದ ನಂತರ ಬಜೆಟ್ ಬದಲಾಗಿದೆ. ಅದನ್ನು ಈಗಿರುವಂತೆ ನೋಡಿ.',
    OVERSPEND_LIMIT:
      'ಹೆಚ್ಚುವರಿ ಖರ್ಚಿನ ಹಲವು ಕೋರಿಕೆಗಳು ಕಾಯುತ್ತಿವೆ. ಮೊದಲು ಒಂದನ್ನು ನಿರ್ಧರಿಸಿ ಅಥವಾ ಹಿಂಪಡೆಯಿರಿ.',
    OVERSPEND_OWN_REQUEST: 'ಕೇಳಿದ ಸದಸ್ಯರ ಹೊರತು ಬೇರೊಬ್ಬರು ಈ ಹೆಚ್ಚುವರಿ ಖರ್ಚನ್ನು ನಿರ್ಧರಿಸುತ್ತಾರೆ.',
    OVERSPEND_NOT_YOURS: 'ವ್ಯವಹಾರದ ನೀತಿ ಇದನ್ನು ನಿರ್ಧರಿಸಲು ನಿಮ್ಮನ್ನು ಹೆಸರಿಸಿಲ್ಲ.',
    OVERSPEND_OTHER_SITE: 'ನೀವು ಇತರ ಸೈಟ್‌ಗಳ ಖರೀದಿಗಳನ್ನು ಮಾತ್ರ ಅನುಮೋದಿಸುತ್ತೀರಿ.',
    OVERSPEND_OVER_LIMIT: 'ಈ ಹೆಚ್ಚುವರಿ ಖರ್ಚು ನೀವು ಅನುಮೋದಿಸಬಹುದಾದ ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚು.',
    OVERSPEND_DECIDED: 'ಈ ಕೋರಿಕೆ ಇನ್ನು ಕಾಯುತ್ತಿಲ್ಲ. ಅದನ್ನು ಈಗಿರುವಂತೆ ನೋಡಿ.',
    BUDGET_NOT_YOURS: 'ವ್ಯವಹಾರದ ಬಜೆಟ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳು ನಿಮಗೆ ಬಜೆಟ್ ನಿಗದಿಪಡಿಸಲು ಬಿಡುವುದಿಲ್ಲ.',
    BUDGET_OTHER_SITE: 'ನೀವು ಇತರ ಸೈಟ್‌ಗಳಿಗೆ ಮಾತ್ರ ಬಜೆಟ್ ನಿಗದಿಪಡಿಸುತ್ತೀರಿ.',
    BUDGET_OVER_LIMIT: 'ಈ ಬಜೆಟ್ ನೀವು ಅನುಮೋದಿಸಬಹುದಾದ ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚು.',
    BUDGET_POLICY_CHANGED:
      'ನೀವು ತೆರೆದ ನಂತರ ಬಜೆಟ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳನ್ನು ಮತ್ತೆ ಉಳಿಸಲಾಗಿದೆ. ಅವುಗಳನ್ನು ಈಗಿರುವಂತೆ ನೋಡಿ.',
    BUDGET_POLICY_INVALID: 'ಈ ಬಜೆಟ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳನ್ನು ಉಳಿಸಲಾಗದು. ಪ್ರತಿಯೊಂದರಲ್ಲೂ ಒಂದನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
    OVERSPEND_REQUEST_ENDED:
      'ಇದು ಯಾವ ಅನುಮೋದನಾ ಕೋರಿಕೆಗಾಗಿಯೋ ಅದು ಇನ್ನು ಕಾಯುತ್ತಿಲ್ಲ ಅಥವಾ ಅನುಮೋದಿತವಾಗಿಲ್ಲ. ಬೇರೆಯದನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
    // Purchase approvals (purchasing.md §8, TD-05).
    policy_amount: 'ಮೊತ್ತವನ್ನು ರೂಪಾಯಿಗಳಲ್ಲಿ ಬರೆಯಿರಿ, ಉದಾಹರಣೆಗೆ 15000 ಅಥವಾ 15000.50.',
    policy_tolerance: 'ಬೆಲೆ ಏರಿಕೆಯನ್ನು 0 ರಿಂದ 100 ರ ನಡುವಿನ ಶೇಕಡಾವಾರು ಆಗಿ ಬರೆಯಿರಿ.',
    policy_limit: 'ಪ್ರತಿ ಮಿತಿಯನ್ನು ರೂಪಾಯಿಗಳಲ್ಲಿ ಬರೆಯಿರಿ, ಅಥವಾ ಯಾವುದೇ ಮೊತ್ತಕ್ಕಾಗಿ ಖಾಲಿ ಬಿಡಿ.',
    PURCHASE_APPROVAL_REQUIRED:
      'ಈ ಖರೀದಿಯನ್ನು ಆರ್ಡರ್ ಮಾಡುವ ಮೊದಲು ವ್ಯವಹಾರದ ನೀತಿಯು ಅನುಮೋದನೆ ಕೇಳುತ್ತದೆ. ಇದನ್ನು ಖರೀದಿಯಾಗಿ ಉಳಿಸಿ ಅನುಮೋದನೆ ಕೇಳಿ.',
    PURCHASE_APPROVAL_PENDING:
      'ಈ ಖರೀದಿ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಅನುಮೋದನೆಯಾದ ನಂತರ ಇದನ್ನು ತೆಗೆದುಕೊಂಡು ಆರ್ಡರ್ ಮಾಡಬಹುದು.',
    PURCHASE_APPROVAL_STALE:
      'ಈಗ ಖರೀದಿಸುತ್ತಿರುವುದು ಅನುಮೋದಿಸಿದ್ದಲ್ಲ: ಸರಕು, ಘಟಕಗಳು, ಮಾರಾಟಗಾರ, ಸೈಟ್, ಪಾವತಿ ಅಥವಾ ಬೆಲೆ ಬದಲಾಗಿದೆ. ಮತ್ತೆ ಅನುಮೋದನೆ ಕೇಳಿ.',
    PURCHASE_APPROVAL_REVOKED:
      'ಈ ಖರೀದಿಯನ್ನು ಅನುಮೋದಿಸಿದ ಸದಸ್ಯರು ಈಗ ಅದನ್ನು ಅನುಮೋದಿಸಲು ಆಗುವುದಿಲ್ಲ. ಮತ್ತೆ ಅನುಮೋದನೆ ಕೇಳಿ.',
    PURCHASE_APPROVAL_EXPIRED: 'ಈ ಕೋರಿಕೆಯ ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಅನುಮೋದನೆ ಕೇಳಿ.',
    PURCHASE_APPROVAL_DECIDED: 'ಈ ಕೋರಿಕೆ ಈಗ ಕಾಯುತ್ತಿಲ್ಲ. ಅದು ಈಗ ಇರುವಂತೆ ನೋಡಿ.',
    PURCHASE_APPROVAL_NOT_NEEDED: 'ವ್ಯವಹಾರದ ನೀತಿಯು ಈ ಖರೀದಿಗೆ ಅನುಮೋದನೆ ಕೇಳುವುದಿಲ್ಲ.',
    PURCHASE_APPROVAL_LIMIT:
      'ತುಂಬಾ ಕೋರಿಕೆಗಳು ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿವೆ. ಮೊದಲು ಒಂದನ್ನು ನಿರ್ಧರಿಸಿ ಅಥವಾ ಹಿಂಪಡೆಯಿರಿ.',
    PURCHASE_APPROVAL_OWN_REQUEST: 'ಕೇಳಿದ ಸದಸ್ಯರಲ್ಲದೆ ಬೇರೆಯವರು ಈ ಖರೀದಿಯನ್ನು ಅನುಮೋದಿಸುತ್ತಾರೆ.',
    PURCHASE_APPROVAL_NOT_YOURS: 'ಈ ಖರೀದಿಯನ್ನು ಅನುಮೋದಿಸಲು ವ್ಯವಹಾರದ ನೀತಿಯು ನಿಮ್ಮನ್ನು ಹೆಸರಿಸಿಲ್ಲ.',
    PURCHASE_APPROVAL_OTHER_SITE: 'ನೀವು ಬೇರೆ ಸೈಟ್‌ಗಳ ಖರೀದಿಗಳನ್ನು ಮಾತ್ರ ಅನುಮೋದಿಸುತ್ತೀರಿ.',
    PURCHASE_APPROVAL_OVER_LIMIT: 'ಈ ಖರೀದಿ ನೀವು ಅನುಮೋದಿಸಬಹುದಾದ ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚಾಗಿದೆ.',
    PURCHASE_POLICY_INVALID:
      'ಈ ನೀತಿಯನ್ನು ಉಳಿಸಲಾಗುವುದಿಲ್ಲ. ಪ್ರತಿ ಸದಸ್ಯರನ್ನು ಒಮ್ಮೆ ಮಾತ್ರ ಹೆಸರಿಸಿ, ಮತ್ತು ವ್ಯವಹಾರದ ಸದಸ್ಯರು ಮತ್ತು ಸೈಟ್‌ಗಳನ್ನು ಮಾತ್ರ ಆರಿಸಿ.',
    PURCHASE_POLICY_CHANGED: 'ನೀವು ತೆರೆದ ನಂತರ ನೀತಿಯನ್ನು ಮತ್ತೆ ಉಳಿಸಲಾಗಿದೆ. ಅದು ಈಗ ಇರುವಂತೆ ನೋಡಿ.',
    PURCHASE_NOT_BUYABLE:
      'ಇದರ ಕೆಲವು ಸಾಲುಗಳನ್ನು ಈಗ ಸೈಟ್‌ನಲ್ಲಿ ಖರೀದಿಸಲು ಆಗುವುದಿಲ್ಲ. ಅವುಗಳಿಲ್ಲದೆ ಖರೀದಿಯನ್ನು ಮತ್ತೆ ಉಳಿಸಿ, ನಂತರ ಕೇಳಿ.',
    PURCHASE_NOT_OPEN: 'ಈ ಖರೀದಿಯ ಮೇಲೆ ಈಗ ಕೆಲಸ ನಡೆಯುತ್ತಿಲ್ಲ.',
    NOTHING_TO_APPROVE: 'ಇದರಲ್ಲಿ ಈಗ ಏನನ್ನೂ ಖರೀದಿಸಲು ಆಗುವುದಿಲ್ಲ, ಆದ್ದರಿಂದ ಅನುಮೋದಿಸಲು ಏನೂ ಇಲ್ಲ.',
    GENERIC: 'ಅದು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    CHANNEL_REQUIRED: 'ಆರ್ಡರ್‌ಗಳು, ಪಾವತಿಗಳು ಮತ್ತು ಕೆಲಸಕ್ಕಾಗಿ ಕನಿಷ್ಠ ಒಂದು ಮಾಧ್ಯಮವನ್ನು ಇರಿಸಿಕೊಳ್ಳಿ.',
    CONSENT_MISSING: 'ಮೊದಲು ನಿಮ್ಮ ಗೌಪ್ಯತೆ ಪುಟದಲ್ಲಿ ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿಗಳಿಗೆ ಒಪ್ಪಿಗೆ ನೀಡಿ.',
    CATEGORY_LOCKED: 'ಸೈನ್-ಇನ್ ಕೋಡ್‌ಗಳು ಮತ್ತು ಭದ್ರತಾ ಎಚ್ಚರಿಕೆಗಳನ್ನು ಆಫ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    form: 'ಫಾರ್ಮ್‌ನಲ್ಲಿ ಏನೋ ಕಾಣೆಯಾಗಿತ್ತು; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    CUSTOM_FIELD_INVALID:
      'ಕೆಲಸದ ಬಗ್ಗೆ ಪ್ರಶ್ನೆಗಳ ಕೆಲವು ಉತ್ತರಗಳು ಸರಿಯಿಲ್ಲ; ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    CUSTOM_FIELD_FORBIDDEN: 'ಈ ಉತ್ತರಗಳಲ್ಲಿ ಕೆಲವನ್ನು ಇಲ್ಲಿ ಬದಲಾಯಿಸಲಾಗುವುದಿಲ್ಲ.',
    CUSTOM_FIELD_LOCKED:
      'ಈ ಹಂತದಲ್ಲಿ ನಿಮ್ಮ ಉತ್ತರಗಳನ್ನು ಇನ್ನು ಬದಲಾಯಿಸಲಾಗುವುದಿಲ್ಲ. ಏನಾದರೂ ತಪ್ಪಿದ್ದರೆ ನಮಗೆ ಸಂದೇಶ ಕಳುಹಿಸಿ.',
    STEP_UP_REQUIRED: 'ಮೊದಲು ನಾವು ಕಳುಹಿಸುವ ಕೋಡ್‌ನಿಂದ ದೃಢೀಕರಿಸಿ.',
    STEP_UP_UNAVAILABLE:
      'ನಾವು ಈಗ ನಿಮ್ಮ ಕೋಡ್ ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ; ಒಂದು ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    ALREADY_MEMBER: 'ನೀವು ಈಗಾಗಲೇ ಆ ವ್ಯವಹಾರದಲ್ಲಿದ್ದೀರಿ.',
    INVITATION_GONE: 'ಆ ಆಹ್ವಾನವನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ ಅಥವಾ ಅದರ ಅವಧಿ ಮುಗಿದಿದೆ.',
    TEAM_FULL: 'ಆ ವ್ಯವಹಾರದಲ್ಲಿ ಇನ್ನೊಬ್ಬರಿಗೆ ಸ್ಥಳವಿಲ್ಲ; ಅದರ ಮಾಲೀಕರನ್ನು ಕೇಳಿ.',
    IDENTITY_IN_USE: 'ಆ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಈಗಾಗಲೇ ಬೇರೆ ಖಾತೆಯಲ್ಲಿದೆ.',
    LAST_IDENTITY: 'ಸೈನ್ ಇನ್ ಮಾಡಲು ಕನಿಷ್ಠ ಒಂದು ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಇರಿಸಿ.',
    CONTACT_INVALID: 'ಆ ಫೋನ್ ಸಂಖ್ಯೆ ಅಥವಾ ಇಮೇಲ್ ವಿಳಾಸ ಸರಿಯಾಗಿಲ್ಲ.',
    DATA_REQUEST_OPEN: 'ನಿಮ್ಮದೊಂದು ವಿನಂತಿ ಈಗಾಗಲೇ ನಡೆಯುತ್ತಿದೆ; ಕೆಳಗೆ ನೋಡಿ.',
    DATA_EXPORT_NOT_READY: 'ನಿಮ್ಮ ಡೌನ್‌ಲೋಡ್ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    // TD-06 (purchasing.md §9): ವ್ಯವಹಾರದ ಖರೀದಿ ಆದೇಶಗಳು.
    po_date: 'ಬೇಕಾದ ದಿನಾಂಕವನ್ನು ಕ್ಯಾಲೆಂಡರ್ ದಿನಾಂಕವಾಗಿ ನೀಡಿ, ಅಥವಾ ಖಾಲಿ ಬಿಡಿ.',
    po_terms: 'ನಿಯಮಗಳು ಮತ್ತು ಸೂಚನೆಗಳನ್ನು 1,000 ಅಕ್ಷರಗಳೊಳಗೆ ಇಡಿ.',
    po_reason: 'ರದ್ದುಮಾಡುವ ಕಾರಣವನ್ನು 3 ರಿಂದ 500 ಅಕ್ಷರಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    PURCHASE_ORDER_CHANGED:
      'ಈ ಖರೀದಿ ಆದೇಶಕ್ಕೆ ಹೊಸ ಪರಿಷ್ಕರಣೆ ಇದೆ. ಅದು ಈಗ ಇರುವಂತೆ ನೋಡಿ, ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    PURCHASE_ORDER_NOT_OPEN: 'ಈ ಖರೀದಿ ಆದೇಶ ರದ್ದಾಗಿದೆ, ಅದನ್ನು ತಿದ್ದುಪಡಿ ಮಾಡಲಾಗುವುದಿಲ್ಲ.',
    PURCHASE_ORDER_DISPATCHED:
      'ಇದರ ಸರಕು ಈಗಾಗಲೇ ರವಾನೆಯಾಗಿದೆ, ಆದ್ದರಿಂದ ಇನ್ನು ತಿದ್ದುಪಡಿ ಮಾಡಲಾಗುವುದಿಲ್ಲ. ಸರಕು ತಲುಪಿದ ನಂತರ ಹಿಂತಿರುಗಿಸುವಿಕೆ ಕೇಳಿ.',
    PURCHASE_ORDER_UNCHANGED: 'ಏನೂ ಬದಲಾಗಿಲ್ಲ, ಆದ್ದರಿಂದ ಹೊಸ ಪರಿಷ್ಕರಣೆ ಉಳಿಸಿಲ್ಲ.',
    PURCHASE_ORDER_REVISIONS_FULL:
      'ಈ ಖರೀದಿ ಆದೇಶಕ್ಕೆ ಇರಬಹುದಾದಷ್ಟು ಪರಿಷ್ಕರಣೆಗಳಾಗಿವೆ. ಇದನ್ನು ರದ್ದುಮಾಡಿ ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ.',
    // TD-04 (purchasing.md §7): ವ್ಯವಹಾರದ ಉಳಿಸಿದ ಖರೀದಿಗಳು, ಮತ್ತು ವ್ಯವಹಾರದ್ದನ್ನು ಆರ್ಡರ್ ಮಾಡುವುದು.
    purchase_name: 'ಖರೀದಿಯ ಹೆಸರನ್ನು 1 ರಿಂದ 80 ಅಕ್ಷರಗಳಲ್ಲಿ ನೀಡಿ.',
    purchase_note:
      'ಟಿಪ್ಪಣಿಯನ್ನು 300 ಅಕ್ಷರಗಳೊಳಗೆ ಇಡಿ, ಮತ್ತು ಖರೀದಿಯನ್ನು ಹಿಂದಕ್ಕೆ ಕಳುಹಿಸುವಾಗ ಕಾರಣ ತಿಳಿಸಿ.',
    purchase_place: 'ಸೈಟ್ ಆರಿಸಿ, ಅಥವಾ ಡೆಲಿವರಿ ಆಗುವ ನಗರವನ್ನು ತಿಳಿಸಿ (ಮತ್ತು 6 ಅಂಕಿಯ ಪಿನ್ ಕೋಡ್).',
    PURCHASE_CHANGED: 'ನೀವು ತೆರೆದ ನಂತರ ಈ ಖರೀದಿಯನ್ನು ಮತ್ತೆ ಉಳಿಸಲಾಗಿದೆ. ಅದು ಈಗ ಇರುವಂತೆ ನೋಡಿ.',
    PURCHASE_NOT_HANDED: 'ಈ ಖರೀದಿ ತೆಗೆದುಕೊಳ್ಳಲು ಕಾಯುತ್ತಿಲ್ಲ. ಅದು ಈಗ ಇರುವಂತೆ ನೋಡಿ.',
    NOTHING_TO_TAKE: 'ಇದರ ಯಾವ ಸಾಲನ್ನೂ ಈಗ ಸೈಟ್‌ನಲ್ಲಿ ಖರೀದಿಸಲಾಗುವುದಿಲ್ಲ. ಕಾರಣಗಳು ಕೆಳಗಿವೆ.',
    NOT_PREPARER: 'ಈ ಖರೀದಿಯನ್ನು ಸಿದ್ಧಪಡಿಸಿದ ಸದಸ್ಯರು ಮಾತ್ರ ಅದನ್ನು ಮಾಡಬಹುದು.',
    PURCHASE_LIMIT: 'ವ್ಯವಹಾರದಲ್ಲಿ ತುಂಬಾ ಉಳಿಸಿದ ಖರೀದಿಗಳು ತೆರೆದಿವೆ. ಮೊದಲು ಒಂದನ್ನು ಹಿಂಪಡೆಯಿರಿ.',
    PURCHASE_TOO_LARGE: 'ಒಂದು ಉಳಿಸಿದ ಖರೀದಿಯಲ್ಲಿ ಇಷ್ಟು ಸಾಲುಗಳು ಹಿಡಿಯುವುದಿಲ್ಲ.',
    PLACE_REQUIRED: 'ಡೆಲಿವರಿ ಎಲ್ಲಿಗೆ ಎಂದು ತಿಳಿಸಿ: ವಿಳಾಸವಿರುವ ಸೈಟ್, ಅಥವಾ ನಗರ.',
    SITE_ADDRESS_REQUIRED: 'ಮೊದಲು ಸೈಟ್‌ಗೆ ವ್ಯವಹಾರದ ವಿಳಾಸವೊಂದನ್ನು ನೀಡಿ.',
    CONTEXT_INVALID: 'ಆ ಸೈಟ್ ಮುಚ್ಚಲಾಗಿದೆ, ಅಥವಾ ಅದು ವ್ಯವಹಾರದ ಸೈಟ್ ಅಲ್ಲ. ತೆರೆದಿರುವ ಸೈಟ್ ಆರಿಸಿ.',
    INSTALLATION_NOT_AT_SITE:
      'ವ್ಯವಹಾರದ ಸೈಟ್‌ನ ಆರ್ಡರ್‌ನೊಂದಿಗೆ ಅಳವಡಿಕೆಯನ್ನು ಖರೀದಿಸಲಾಗುವುದಿಲ್ಲ. ಮೊದಲು ಅದನ್ನು ಕಾರ್ಟ್‌ನಿಂದ ತೆಗೆಯಿರಿ.',
    NOTHING_TO_REORDER: 'ಆ ಆರ್ಡರ್‌ನಲ್ಲಿ ಮತ್ತೆ ಖರೀದಿಸಲು ಸರಕುಗಳಿಲ್ಲ.',
    BUYER_ORG_REQUIRED:
      'ಈ ಕಾರ್ಟ್‌ನಲ್ಲಿ ವ್ಯವಹಾರವೊಂದರ BOQ ಸಾಲುಗಳು ಅಥವಾ ಸೈಟ್ ಇದೆ. ಕಾರ್ಟ್‌ನಿಂದ ಅದೇ ವ್ಯವಹಾರಕ್ಕಾಗಿ ಖರೀದಿಸಿ.',
    PLACE_NOT_ALLOWED:
      'ನಿಮ್ಮ ಪಾತ್ರ ಈ ವ್ಯವಹಾರದ ಖರೀದಿಗಳನ್ನು ಸಿದ್ಧಪಡಿಸುತ್ತದೆ, ಆರ್ಡರ್ ಮಾಡುವುದಿಲ್ಲ. ಕಾರ್ಟ್ ಅನ್ನು ವ್ಯವಹಾರಕ್ಕಾಗಿ ಉಳಿಸಿ ಮತ್ತು ಆರ್ಡರ್ ಮಾಡುವ ಸದಸ್ಯರಿಗೆ ಒಪ್ಪಿಸಿ.',
    INVALID_TRANSITION: 'ಇದು ಇನ್ನು ಸಾಧ್ಯವಿಲ್ಲ; ಅದು ಎಲ್ಲಿದೆ ಎಂದು ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    erase_confirm:
      'ಅಳಿಸುವಿಕೆಯನ್ನು ಹಿಂತೆಗೆಯಲು ಸಾಧ್ಯವಿಲ್ಲ ಎಂದು ನಿಮಗೆ ಅರ್ಥವಾಗಿದೆ ಎಂದು ದೃಢೀಕರಿಸಲು ಬಾಕ್ಸ್ ಅನ್ನು ಟಿಕ್ ಮಾಡಿ.',
    contact: 'ನಿಮ್ಮ ಇಮೇಲ್ ವಿಳಾಸ ಅಥವಾ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನಮೂದಿಸಿ.',
    code: '6 ಅಂಕೆಗಳ ಕೋಡ್ ನಮೂದಿಸಿ.',
    issue_short: 'ಸಮಸ್ಯೆಯನ್ನು ಒಂದೆರಡು ವಾಕ್ಯಗಳಲ್ಲಿ ವಿವರಿಸಿ.',
    DELAY_TERMS_CHANGED: 'ಈ ನಡುವೆ ಷರತ್ತುಗಳು ಬದಲಾಗಿವೆ; ಅವುಗಳನ್ನು ಮತ್ತೆ ನೋಡಿ.',
    DELAY_TERMS_OFF: 'ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ಈಗ ವಿಳಂಬ ಷರತ್ತುಗಳು ಲಭ್ಯವಿಲ್ಲ.',
    DELAY_TERMS_INVALID:
      'ಸೂಚಿಸಿದ ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ ಕಳೆದಿದೆ; ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಂದ ಹೊಸ ದಿನಾಂಕ ಕೇಳಿ.',
    DELAY_TERMS_INVALID_STATE: 'ಈ ಷರತ್ತುಗಳಿಗೆ ಈಗಾಗಲೇ ಉತ್ತರಿಸಲಾಗಿದೆ.',
    HANDOVER_DONE: 'ಹಸ್ತಾಂತರ ಮುಗಿದಿದೆ, ಆದ್ದರಿಂದ ವಿಳಂಬ ಷರತ್ತುಗಳು ಇನ್ನು ಬದಲಾಗುವುದಿಲ್ಲ.',
    NOT_ASSIGNEE: 'ಈ ಪ್ರಶ್ನೆ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ತಂಡಕ್ಕಾಗಿ, ನಿಮಗಲ್ಲ.',
    RFI_CHANGED: 'ನೀವು ತೆರೆದ ನಂತರ ಈ ಪ್ರಶ್ನೆ ಬದಲಾಗಿದೆ; ಮತ್ತೆ ನೋಡಿ.',
    RFI_INVALID: 'ನಿಮ್ಮ ಉತ್ತರ ಬರೆಯಿರಿ, 2,000 ಅಕ್ಷರಗಳವರೆಗೆ.',
    TRANSMITTAL_CHANGED: 'ನೀವು ತೆರೆದ ನಂತರ ಈ ಟ್ರಾನ್ಸ್‌ಮಿಟಲ್ ಬದಲಾಗಿದೆ; ಮತ್ತೆ ನೋಡಿ.',
    HOLDUP_INVALID_STATE: 'ಈ ತಡೆಗೆ ಈಗಾಗಲೇ ಉತ್ತರಿಸಲಾಗಿದೆ.',
    DELAY_NOTE_INVALID: 'ಕಾರಣವನ್ನು 10 ರಿಂದ 500 ಅಕ್ಷರಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    delay_note: 'ಕಾರಣವನ್ನು 10 ರಿಂದ 500 ಅಕ್ಷರಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    SNAGS_OPEN:
      'ತೆರೆದಿರುವ ದೋಷಗಳು ಈ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿದಿವೆ. ಮೊದಲು ಅವುಗಳ ಸರಿಪಡಿಕೆಯನ್ನು ಪರಿಶೀಲಿಸಿ, ಅಥವಾ ದೋಷವನ್ನು ಇದ್ದಂತೆಯೇ ಬರಹದಲ್ಲಿ ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    MILESTONE_SETTLED:
      'ಈ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗೆ ಈಗಾಗಲೇ ಪಾವತಿಯಾಗಿದೆ, ಆದ್ದರಿಂದ ಇದಕ್ಕೆ ದೋಷ ದಾಖಲಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ಬದಲಿಗೆ ನಮ್ಮ ಸಹಾಯ ಕೇಳಿ.',
    SNAG_NOT_YOURS: 'ಈ ದೋಷವನ್ನು ದಾಖಲಿಸಿದವರು ಮಾತ್ರ ಇದನ್ನು ಹಿಂಪಡೆಯಬಹುದು.',
    PHOTO_NOT_ALLOWED: 'ನೀವೇ ತೆಗೆದ ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    PROJECT_NOT_ACTIVE: 'ಈ ಪ್ರಾಜೆಕ್ಟ್ ಈಗ ನಡೆಯುತ್ತಿಲ್ಲ.',
    snag_title: 'ದೋಷ ಏನು ಎಂದು ಕೆಲವು ಪದಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    snag_reason: 'ಇನ್ನೂ ಏನು ಸರಿಯಿಲ್ಲ ಎಂದು ಕೆಲವು ಪದಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    snag_statement:
      'ಇದನ್ನು ಇದ್ದಂತೆಯೇ ಒಪ್ಪುತ್ತೀರಿ ಎಂದು ನಿಮ್ಮದೇ ಮಾತುಗಳಲ್ಲಿ ಬರೆಯಿರಿ (ಕನಿಷ್ಠ 10 ಅಕ್ಷರಗಳು).',
    snag_acknowledge:
      'ಈ ದೋಷ ಇರುವಾಗಲೇ ಹಣವನ್ನು ಬಿಡುಗಡೆ ಮಾಡಬಹುದು ಎಂದು ದೃಢೀಕರಿಸಲು ಬಾಕ್ಸ್ ಅನ್ನು ಟಿಕ್ ಮಾಡಿ.',
    cancel_reason: 'ನೀವು ಏಕೆ ರದ್ದುಗೊಳಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ನಮಗೆ ತಿಳಿಸಿ.',
    GALLERY_NOT_AVAILABLE: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಒಪ್ಪಂದವಾದ ನಂತರವೇ ಫೋಟೋಗಳನ್ನು ಹಂಚಿಕೊಳ್ಳಬಹುದು.',
    payment_unavailable: 'ಆನ್‌ಲೈನ್ ಪಾವತಿ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ; ಪಾವತಿಗಾಗಿ ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
    address: 'ಸೈಟ್ ವಿಳಾಸವನ್ನು 6 ಅಂಕೆಗಳ PIN ಕೋಡ್ ಮತ್ತು ಅಲ್ಲಿರುವ ವ್ಯಕ್ತಿಯ ಹೆಸರಿನೊಂದಿಗೆ ಸೇರಿಸಿ.',
    scope: 'ಕೆಲಸದ ಬಗ್ಗೆ ಇನ್ನೂ ಸ್ವಲ್ಪ ತಿಳಿಸಿ (10 ಅಥವಾ ಹೆಚ್ಚು ಅಕ್ಷರಗಳು).',
    project_photos: 'ಒಂದು ವಿನಂತಿಗೆ ಗರಿಷ್ಠ 20 ಸೈಟ್ ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಬಹುದು; ಕಡಿಮೆ ಇರಿಸಿ.',
    OTP_RATE_LIMITED: 'ತುಂಬಾ ಕೋಡ್‌ಗಳನ್ನು ಕೇಳಲಾಗಿದೆ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    MEDIA_QUOTA_EXCEEDED:
      'ಒಂದು ದಿನಕ್ಕೆ ಇವು ತುಂಬಾ ಫೈಲ್‌ಗಳು; ನಾಳೆ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ನಮ್ಮ ಸಹಾಯ ಕೇಳಿ.',
    MEDIA_UPLOADER_NOT_ALLOWED: 'ಈ ರೀತಿಯ ಫೈಲ್ ಅನ್ನು ಇಲ್ಲಿ ಸೇರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    MEDIA_MISMATCH: 'ಈ ಫೈಲ್ ತಾನು ಹೇಳಿಕೊಳ್ಳುವ ರೀತಿಯದಲ್ಲ; ಬೇರೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    RATE_LIMITED: 'ಒಮ್ಮೆಗೇ ತುಂಬಾ ಪ್ರಯತ್ನಗಳು; ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    ADULT_DECLARATION_REQUIRED:
      'ಈ ಸೇವೆ ವಯಸ್ಕರಿಗೆ ಮಾತ್ರ. ನಿಮ್ಮ ಖಾತೆ ತೆರೆಯಲು “ನನಗೆ 18 ವರ್ಷ ಅಥವಾ ಅದಕ್ಕಿಂತ ಹೆಚ್ಚು ವಯಸ್ಸಾಗಿದೆ” ಆಯ್ಕೆಮಾಡಿ ಮತ್ತು ನಿಮ್ಮ ಕೋಡ್ ಅನ್ನು ಮತ್ತೆ ನಮೂದಿಸಿ.',
    OTP_INVALID: 'ಈ ಕೋಡ್ ಸರಿಯಿಲ್ಲ. ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    OTP_EXPIRED: 'ಈ ಕೋಡ್‌ನ ಅವಧಿ ಮುಗಿದಿದೆ. ಹೊಸದನ್ನು ಕೇಳಿ.',
    OTP_LOCKED: 'ತುಂಬಾ ತಪ್ಪು ಕೋಡ್‌ಗಳು. ಹೊಸದನ್ನು ಕೇಳಿ.',
    OTP_DELIVERY_FAILED: 'ನಮಗೆ ಈಗ ಕೋಡ್ ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    ADDRESS_CONTACT_REQUIRED: 'ವಿಳಾಸಕ್ಕೆ ಸೈಟ್‌ನಲ್ಲಿರುವ ವ್ಯಕ್ತಿಯ ಹೆಸರನ್ನು ಸೇರಿಸಿ.',
    ADDRESS_NOT_FOUND: 'ನಿಮ್ಮ ವಿಳಾಸಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    INVITE_NOT_YOURS:
      'ಈ ಆಹ್ವಾನ ಬೇರೆ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ಗೆ. ನಿಮ್ಮ ವೆಂಡರ್ ಆಹ್ವಾನಿಸಿದ್ದರಿಂದಲೇ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    ESCROW_OFF:
      'ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ನೀವು ನಿಮ್ಮ ವೆಂಡರ್‌ಗೆ ನೇರವಾಗಿ ಪಾವತಿಸುತ್ತೀರಿ; ಇಲ್ಲಿ ಏನೂ ಪಾವತಿಯಾಗುವುದಿಲ್ಲ.',
    SERVICE_UNAVAILABLE: 'ನಾವು ಈ ಸೇವೆಯನ್ನು ಇನ್ನೂ ನೀಡುತ್ತಿಲ್ಲ.',
    SITE_CHANGED: 'ಕೊಟೇಶನ್‌ಗಳನ್ನು ಮಾಡಿದ ನಂತರ ಸೈಟ್ ಬದಲಾಗಿದೆ; ಮುಂದುವರಿಯಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    VENDOR_AT_CAPACITY:
      'ಈ ಗುತ್ತಿಗೆದಾರರು ಈಗ ಹೆಚ್ಚಿನ ಕೆಲಸ ತೆಗೆದುಕೊಳ್ಳಲು ಸಾಧ್ಯವಿಲ್ಲ; ಬೇರೆ ಕೊಟೇಶನ್ ಆಯ್ಕೆ ಮಾಡಿ.',
    COMMISSION_UNSET: 'ನಾವು ಈಗ ಒಪ್ಪಂದವನ್ನು ಸಿದ್ಧಪಡಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಮುಂದುವರಿಯಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    CONTRACT_PDF_NOT_READY: 'ಒಪ್ಪಂದ ಇನ್ನೂ ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಹೊತ್ತಿನಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    CONTRACT_NOT_SIGNED: 'ಪಾವತಿಸುವ ಮೊದಲು ನೀವಿಬ್ಬರೂ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಬೇಕು.',
    SIGNATURE_DECLINED: 'ಈ ಒಪ್ಪಂದವನ್ನು ನಿರಾಕರಿಸಲಾಗಿದೆ.',
    ESIGN_EXCLUDED:
      'ಈ ಒಪ್ಪಂದಕ್ಕೆ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಸಹಿ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ; ಕಾಗದದ ಮೇಲೆ ಸಹಿ ಮಾಡಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    ESTAMP_UNAVAILABLE:
      'ನಾವು ಈಗ ಒಪ್ಪಂದಕ್ಕೆ ಸ್ಟ್ಯಾಂಪ್ ಹಾಕಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ; ಒಂದು ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    ESTAMP_MISMATCH:
      'ಒಪ್ಪಂದದ ಸ್ಟ್ಯಾಂಪ್ ಅನ್ನು ನಾವು ಪರಿಶೀಲಿಸಬೇಕಿದೆ; ಸಹಿಯ ಬಗ್ಗೆ ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
    PAYMENT_IN_PROGRESS: 'ಒಂದು ಪಾವತಿ ನಡೆಯುತ್ತಿದೆ; ಅದು ಮುಗಿಯುವವರೆಗೆ ಕಾಯಿರಿ.',
    PAYMENT_LAPSING: 'ಹಿಂದಿನ ಪಾವತಿಯ ಸಮಯ ಈಗಷ್ಟೇ ಮುಗಿದಿದೆ; ಒಂದು ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    INSPECTION_FEE_NOT_PAYABLE: 'ಈ ಪರಿಶೀಲನಾ ಶುಲ್ಕ ಪಾವತಿಗೆ ಬಾಕಿ ಇಲ್ಲ; ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    APPROVAL_PENDING:
      'ಒಂದು ಮೈಲ್‌ಸ್ಟೋನ್ ನಿಮ್ಮ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ; ಮೊದಲು ಅದನ್ನು ಅನುಮೋದಿಸಿ ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ದಾಖಲಿಸಿ.',
    MILESTONE_OUT_OF_ORDER: 'ಹಿಂದಿನ ಮೈಲ್‌ಸ್ಟೋನ್ ಮೊದಲು ಬರುತ್ತದೆ.',
    MILESTONE_RELEASED: 'ಆ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗೆ ಈಗಾಗಲೇ ಪಾವತಿಯಾಗಿದೆ; ಕೆಳಗೆ ನಮಗೆ ಬರೆಯಿರಿ.',
    SLOT_TAKEN: 'ಆ ಸಮಯವನ್ನು ಈಗಷ್ಟೇ ಬೇರೆಯವರು ಪಡೆದಿದ್ದಾರೆ; ಬೇರೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    NOT_DELIVERED: 'ನಿಮ್ಮ ಸರಕು ತಲುಪಿದ ನಂತರ ಸಮಯವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    JOB_NOT_SCHEDULABLE: 'ಈ ಕೆಲಸಕ್ಕೆ ಈಗಾಗಲೇ ಸಮಯ ನಿಗದಿಯಾಗಿದೆ.',
    THREAD_UNAVAILABLE: 'ಸಂದೇಶಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    question_empty: 'ಮೊದಲು ಆ ಸಾಲಿನ ಬಗ್ಗೆ ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಬರೆಯಿರಿ.',
    QUESTIONS_CLOSED:
      'ಈ ಕೊಟೇಶನ್‌ಗೆ ಇನ್ನು ಪ್ರಶ್ನೆಗಳನ್ನು ಕೇಳಲು ಸಾಧ್ಯವಿಲ್ಲ: ಹೊಸ ಆವೃತ್ತಿ ಅಥವಾ ಬೇರೆ ಕೊಟೇಶನ್ ಆಯ್ಕೆಯಾಗಿದೆ.',
    LINE_NOT_FOUND: 'ಆ ಸಾಲು ಈಗ ಕೊಟೇಶನ್‌ನಲ್ಲಿ ಇಲ್ಲ; ಹೋಲಿಕೆಯನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    IDEMPOTENCY_KEY_REUSED: 'ಆ ಸಂದೇಶವನ್ನು ಈಗಾಗಲೇ ಕಳುಹಿಸಲಾಗಿದೆ; ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    CONFLICT: 'ಈ ನಡುವೆ ಏನೋ ಬದಲಾಗಿದೆ; ರಿಫ್ರೆಶ್ ಮಾಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    PLAN_CHANGED: 'ನೀವು ನೋಡಿದ ನಂತರ ಪಾವತಿ ಯೋಜನೆ ಬದಲಾಗಿದೆ; ಅದನ್ನು ಮತ್ತೆ ಪರಿಶೀಲಿಸಿ, ನಂತರ ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    CONTRACT_PLAN_INVALID:
      'ಒಪ್ಪಂದವನ್ನು ಸಿದ್ಧಪಡಿಸುವ ಮೊದಲು ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಪಾವತಿ ಯೋಜನೆಯನ್ನು ನಮ್ಮ ತಂಡ ಸರಿಹೊಂದಿಸಬೇಕು. ನಮಗೆ ಬರೆಯಿರಿ ಅಥವಾ ಕರೆ ಮಾಡಿ, ನಾವು ಅದನ್ನು ಸರಿಪಡಿಸುತ್ತೇವೆ.',
    BANK_TRANSFER_BELOW_MIN:
      'ಈ ಪಾವತಿ ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಕನಿಷ್ಠ ಮೊತ್ತಕ್ಕಿಂತ ಕಡಿಮೆ ಇದೆ; ಇದನ್ನು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಿ.',
    BANK_TRANSFER_UNAVAILABLE:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿ ಲಭ್ಯವಿಲ್ಲ; ಬದಲಿಗೆ ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಿ.',
    BANK_TRANSFER_EMI:
      'ವೆಚ್ಚರಹಿತ EMI ಯೋಜನೆಯನ್ನು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಲಾಗುತ್ತದೆ, ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಅಲ್ಲ.',
    DEPOSIT_UNAVAILABLE: 'ಈ ಆರ್ಡರ್‌ಗೆ ಮುಂಗಡ ಪಾವತಿ ಲಭ್ಯವಿಲ್ಲ; ಬದಲಿಗೆ ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ಪಾವತಿಸಿ.',
    DEPOSIT_PERCENT: 'ಮುಂಗಡದ ಈ ಶೇಕಡಾವಾರು ಲಭ್ಯವಿಲ್ಲ; ಮುಂಗಡವನ್ನು ಮತ್ತೆ ಆರಿಸಿ.',
    DEPOSIT_EMI: 'ವೆಚ್ಚರಹಿತ EMI ಯೋಜನೆಯು ಪೂರ್ತಿ ಬೆಲೆಯನ್ನು ಪಾವತಿಸುತ್ತದೆ; ಅದು ಮುಂಗಡದ ಜೊತೆ ಸಾಧ್ಯವಿಲ್ಲ.',
    DEPOSIT_TRADE_CREDIT:
      'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಪೂರ್ತಿ ಆರ್ಡರ್ ಅನ್ನು ಪಾವತಿಸುತ್ತದೆ; ಅದು ಮುಂಗಡದ ಜೊತೆ ಸಾಧ್ಯವಿಲ್ಲ.',
    DEPOSIT_BANK_TRANSFER:
      'ಮುಂಗಡವನ್ನು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಲಾಗುತ್ತದೆ, ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಅಲ್ಲ.',
    DEPOSIT_NOTHING:
      'ಈ ಆರ್ಡರ್‌ನಲ್ಲಿ ಯಾವ ಮಾರಾಟಗಾರರ ಭಾಗವೂ ಮುಂಗಡಕ್ಕೆ ಸಾಕಷ್ಟು ದೊಡ್ಡದಿಲ್ಲ; ಬದಲಿಗೆ ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ಪಾವತಿಸಿ.',
    BALANCE_NOT_DUE: 'ಈ ಆರ್ಡರ್‌ನಲ್ಲಿ ಈಗ ಪಾವತಿಸಲು ಬಾಕಿ ಇಲ್ಲ; ಸ್ಥಿತಿ ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    BALANCE_PROCESSING:
      'ಈ ಬಾಕಿಯ ಒಂದು ಪಾವತಿಯನ್ನು ದೃಢೀಕರಿಸಲಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಕಾಯಿರಿ, ನಂತರ ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    DEBIT_NOTE_INVALID_STATE:
      'ಈ ಬೆಲೆ ಏರಿಕೆಯನ್ನು ಇನ್ನು ಪಾವತಿಸಲು ಅಥವಾ ನಿರಾಕರಿಸಲು ಆಗದು; ಸ್ಥಿತಿ ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    DEBIT_NOTE_PROCESSING:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಒಂದು ಪಾವತಿಯನ್ನು ದೃಢೀಕರಿಸಲಾಗುತ್ತಿದೆ; ಸ್ವಲ್ಪ ಕಾಯಿರಿ, ನಂತರ ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    DEBIT_NOTE_NOT_PAYABLE:
      'ಈ ಆರ್ಡರ್ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಪಾವತಿಸಿರಲಿಲ್ಲ, ಆದ್ದರಿಂದ ಏರಿಕೆಯನ್ನು ಇಲ್ಲಿ ಪಾವತಿಸಲಾಗದು; ನಮ್ಮ ಸಹಾಯವನ್ನು ಕೇಳಿ.',
    NOT_FUNDING:
      'ಈ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗೆ ಯಾವುದೇ ಪಾವತಿ ತೆರೆದಿಲ್ಲ. ಮುಂದೇನು ಎಂದು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ನೋಡಿ.',
    EMI_PLAN_UNKNOWN:
      'ಈ ಮೊತ್ತಕ್ಕೆ ಆ EMI ಪ್ಲಾನ್ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಕೆಳಗೆ ಮತ್ತೆ ಆಯ್ಕೆ ಮಾಡಿ.',
    NO_COST_EMI_UNAVAILABLE:
      'ಆ ಪ್ಲಾನ್‌ನಲ್ಲಿ ಈಗ ನೋ-ಕಾಸ್ಟ್ EMI ಲಭ್ಯವಿಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಪೂರ್ಣವಾಗಿ ಪಾವತಿಸಿ ಅಥವಾ ಪಾವತಿ ಪುಟದಲ್ಲಿ EMI ಆಯ್ಕೆ ಮಾಡಿ.',
    PARTNER_PAYING:
      'ನಿಮ್ಮ ಸಾಲದಾತರು ಈ ಮೈಲ್‌ಸ್ಟೋನ್ ಅನ್ನು ಪಾವತಿಸುತ್ತಿದ್ದಾರೆ. ಅವರ ವರ್ಗಾವಣೆ ಬಂದ ನಂತರ ಇದು ಪಾವತಿಯಾಗಿದೆ ಎಂದು ಕಾಣುತ್ತದೆ.',
    CONSENT_REQUIRED:
      'ಈ ವಿವರಗಳನ್ನು ಸಾಲದಾತರೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಲು ಒಪ್ಪಿಗೆ ನೀಡಲು ಬಾಕ್ಸ್ ಅನ್ನು ಟಿಕ್ ಮಾಡಿ.',
    PHONE_REQUIRED:
      'ಮೊದಲು ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ಸೇರಿಸಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ; ಸಾಲದಾತರಿಗೆ ಅದು ಬೇಕು.',
    FINANCING_UNAVAILABLE:
      'ಹಣಕಾಸು ಸೌಲಭ್ಯ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಏನನ್ನೂ ಕಳುಹಿಸಲಾಗಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    FINANCING_OPEN: 'ಈ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಈಗಾಗಲೇ ಒಂದು ಅರ್ಜಿ ಪ್ರಗತಿಯಲ್ಲಿದೆ.',
    FINANCING_AMOUNT: 'ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಲು ಉಳಿದಿರುವಷ್ಟನ್ನು ಮಾತ್ರ ಗರಿಷ್ಠವಾಗಿ ಕೇಳಿ.',
    FINANCING_TENURE: 'ಸಾಲದಾತರು ನೀಡುವ ಸಾಲದ ಅವಧಿಯನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    FINANCING_EXPIRED:
      'ಸಾಲದಾತರ ಕೊಡುಗೆಯ ಅವಧಿ ಮುಗಿದಿದೆ. ನಿಮಗೆ ಇನ್ನೂ ಸಾಲ ಬೇಕಿದ್ದರೆ ಮತ್ತೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ.',
    FINANCING_NOT_ACCEPTED: 'ಮೊದಲು ನಿಮ್ಮ ಸಾಲದಾತರು ಅನುಮೋದಿಸಿದ ಸಾಲವನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    FINANCING_INSUFFICIENT:
      'ನಿಮ್ಮ ಸಾಲದಲ್ಲಿ ಉಳಿದಿರುವ ಮೊತ್ತ ಈ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗೆ ಸಾಕಾಗುವುದಿಲ್ಲ; ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ.',
    FINANCING_IN_USE:
      'ಸಾಲದಾತರು ಈ ಸಾಲದಿಂದ ಒಂದು ಮೈಲ್‌ಸ್ಟೋನ್ ಪಾವತಿಸಿದ್ದಾರೆ; ಇದನ್ನು ಕೊನೆಗೊಳಿಸಲು ಸಾಲದಾತರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    KFS_CHANGED: 'ಸಾಲದಾತರ ನಿಯಮಗಳು ಬದಲಾಗಿವೆ; ಒಪ್ಪಿಕೊಳ್ಳುವ ಮೊದಲು ಅವುಗಳನ್ನು ಮತ್ತೆ ಓದಿ.',
    TRADE_ACCOUNT_UNVERIFIED: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಪರಿಶೀಲಿತ ಟ್ರೇಡ್ ಖಾತೆಗೆ ಮಾತ್ರ.',
    TRADE_CREDIT_AMOUNT: 'ಕನಿಷ್ಠ ₹1 ಮತ್ತು ಗರಿಷ್ಠ ₹1 ಕೋಟಿಯ ಮಿತಿಯನ್ನು ಕೇಳಿ.',
    TRADE_CREDIT_IN_USE:
      'ಸಾಲದಾತರು ಈ ಕ್ರೆಡಿಟ್ ಲೈನ್‌ನಿಂದ ಆರ್ಡರ್‌ಗಳನ್ನು ಪಾವತಿಸಿದ್ದಾರೆ; ಇದನ್ನು ಮುಚ್ಚಲು ಸಾಲದಾತರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    TRADE_CREDIT_NONE:
      'ನಿಮ್ಮ ವ್ಯಾಪಾರಕ್ಕೆ ಯಾವುದೇ ಒಪ್ಪಿದ ಕ್ರೆಡಿಟ್ ಲೈನ್ ಇಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ ಅಥವಾ ಮೊದಲು ಅರ್ಜಿ ಸಲ್ಲಿಸಿ.',
    TRADE_CREDIT_SHORT:
      'ನಿಮ್ಮ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಉಳಿದಿರುವ ಮೊತ್ತ ಈ ಆರ್ಡರ್‌ಗೆ ಸಾಕಾಗುವುದಿಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ.',
    TRADE_CREDIT_OWNER: 'ವ್ಯಾಪಾರದ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್‌ನಿಂದ ಅದರ ಮಾಲೀಕರು ಮಾತ್ರ ಪಾವತಿಸಬಹುದು.',
    TRADE_CREDIT_BUSINESS:
      'ನಿಮ್ಮ ವ್ಯಾಪಾರದ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್‌ನಿಂದ ಪಾವತಿಸಲು ಕಾರ್ಟ್‌ನಲ್ಲಿ ಆ ವ್ಯಾಪಾರವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    TRADE_CREDIT_EMI:
      'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಜೊತೆಗೆ EMI ಪ್ಲಾನ್ ಬಳಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಯಾವುದಾದರೂ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    SUPPLIER_CREDIT_UNAVAILABLE:
      'ಈ ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್ ಈ ಆರ್ಡರ್‌ಗೆ ತೆರೆದಿಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ.',
    SUPPLIER_CREDIT_BUSINESS:
      'ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಖರೀದಿಸಲು ಕಾರ್ಟ್‌ನಲ್ಲಿ ನಿಮ್ಮ ವ್ಯಾಪಾರವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    SUPPLIER_CREDIT_ONE_SUPPLIER:
      'ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್ ಅವರ ಸರಕುಗಳಿಗೆ ಮಾತ್ರ ಪಾವತಿಸುತ್ತದೆ; ಇತರ ಸರಬರಾಜುದಾರರ ಸರಕುಗಳನ್ನು ಕಾರ್ಟ್‌ನಿಂದ ತೆಗೆಯಿರಿ.',
    SUPPLIER_CREDIT_NOT_WITH:
      'ಕ್ರೆಡಿಟ್ EMI ಪ್ಲಾನ್, ಠೇವಣಿ, ಹಂಚಿದ ವಾಹನ, ಅಳವಡಿಕೆ, ಮಾದರಿ ಅಥವಾ ಪ್ರಚಾರಕ್ಕೆ ಪಾವತಿಸುವುದಿಲ್ಲ; ಅದನ್ನು ತೆಗೆಯಿರಿ ಅಥವಾ ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ.',
    SUPPLIER_CREDIT_TERMS:
      'ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡುವ ಮೊದಲು ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್ ಮಿತಿ ಮತ್ತು ದಿನಗಳನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    SUPPLIER_CREDIT_OVERDUE:
      'ಈ ಕ್ರೆಡಿಟ್‌ನ ಒಂದು ಆರ್ಡರ್ ಅದರ ಬಾಕಿ ದಿನವನ್ನು ದಾಟಿದೆ; ಮತ್ತೆ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡುವ ಮೊದಲು ಸರಬರಾಜುದಾರರಿಗೆ ಪಾವತಿಸಿ.',
    SUPPLIER_CREDIT_OVER_LIMIT:
      'ಈ ಆರ್ಡರ್ ಸರಬರಾಜುದಾರರ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಲಭ್ಯವಿರುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಸರಬರಾಜುದಾರರ ಅನುಮೋದನೆ ಕೇಳಿ ಅಥವಾ ಬೇರೆ ರೀತಿಯಲ್ಲಿ ಪಾವತಿಸಿ.',
    SUPPLIER_CREDIT_NO_APPROVER:
      'ಈ ಸರಬರಾಜುದಾರರು ಕ್ರೆಡಿಟ್ ಮಿತಿಗಿಂತ ಹೆಚ್ಚಿನ ಆರ್ಡರ್‌ಗಳನ್ನು ಅನುಮೋದಿಸುವುದಿಲ್ಲ.',
    SUPPLIER_CREDIT_APPROVAL:
      'ಸರಬರಾಜುದಾರರ ಅನುಮೋದನೆಯನ್ನು ಈ ಆರ್ಡರ್‌ಗೆ ಬಳಸಲು ಸಾಧ್ಯವಿಲ್ಲ: ಅದು ಮುಗಿದಿದೆ ಅಥವಾ ಆರ್ಡರ್ ದೊಡ್ಡದಿದೆ.',
    SUPPLIER_CREDIT_ASK_OPEN:
      'ಒಂದು ವಿನಂತಿ ಈಗಾಗಲೇ ಸರಬರಾಜುದಾರರ ಬಳಿ ಇದೆ; ಅದರ ಉತ್ತರಕ್ಕಾಗಿ ಕಾಯಿರಿ ಅಥವಾ ಅದನ್ನು ಹಿಂಪಡೆಯಿರಿ.',
    SUPPLIER_CREDIT_NOT_OVER:
      'ಈ ಆರ್ಡರ್ ಲಭ್ಯವಿರುವ ಮೊತ್ತದಲ್ಲಿ ಸರಿಹೊಂದುತ್ತದೆ; ಅನುಮೋದನೆ ಇಲ್ಲದೆ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಿ.',
    SUPPLIER_CREDIT_LIMIT: 'ಆ ಮೊತ್ತ ಈ ಸರಬರಾಜುದಾರರು ಒಂದು ಖಾತೆಗೆ ನೀಡಬಹುದಾದ ಗರಿಷ್ಠಕ್ಕಿಂತ ಹೆಚ್ಚು.',
    SUPPLIER_CREDIT_APPROVAL_STATE: 'ಆ ವಿನಂತಿಗೆ ಈಗಾಗಲೇ ಉತ್ತರಿಸಲಾಗಿದೆ ಅಥವಾ ಅದನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    SUPPLIER_CREDIT_CLOSED: 'ಈ ಕ್ರೆಡಿಟ್ ಖಾತೆ ಮುಚ್ಚಲಾಗಿದೆ.',
    trade_credit_no_business: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಪರಿಶೀಲಿತ ಟ್ರೇಡ್ ಖಾತೆಯ ಮಾಲೀಕರಿಗಾಗಿ.',
    slot: 'ಕೆಲಸಕ್ಕೆ ಸಮಯವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    reason: 'ನೀವು ಏಕೆ ರದ್ದುಗೊಳಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ನಮಗೆ ತಿಳಿಸಿ (ಕೆಲವು ಪದಗಳಲ್ಲಿ).',
    TOO_LATE_TO_CANCEL:
      'ಆರಂಭಕ್ಕೆ 4 ಗಂಟೆಗಿಂತ ಕಡಿಮೆ ಸಮಯವಿದೆ, ಆದ್ದರಿಂದ ನಾವೇ ನಿಮಗಾಗಿ ರದ್ದುಗೊಳಿಸುತ್ತೇವೆ: ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    JOB_NOT_CANCELLABLE:
      'ಈ ಕೆಲಸವನ್ನು ಈಗ ರದ್ದುಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಅದನ್ನು ಅನುಮೋದಿಸಿ ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ದಾಖಲಿಸಿ.',
    JOB_INVALID_STATE: 'ಈ ಕೆಲಸಕ್ಕೆ ಆ ಹಂತ ಇನ್ನು ತೆರೆದಿಲ್ಲ; ಅದು ಎಲ್ಲಿದೆ ಎಂದು ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    JOB_RELEASED: 'ಈ ಕೆಲಸಕ್ಕೆ ಈಗಾಗಲೇ ಹಣ ಪಾವತಿಸಲಾಗಿದೆ; ನಮಗೆ ಬರೆಯಿರಿ ಅಥವಾ ಕರೆ ಮಾಡಿ.',
    JOB_NOT_PAYABLE: 'ಈ ಬುಕಿಂಗ್ ಇನ್ನು ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿಲ್ಲ.',
    PAYMENT_LAPSED: 'ಪಾವತಿಸುವ ಸಮಯ ಮುಗಿದಿದೆ ಮತ್ತು ಬುಕ್ ಮಾಡಿದ ಸಮಯವನ್ನು ಬಿಡಲಾಗಿದೆ. ಮತ್ತೆ ಬುಕ್ ಮಾಡಿ.',
    PACKAGE_QUOTE_EXPIRED:
      'ಆ ಬೆಲೆಯ ಅವಧಿ ಮುಗಿದಿದೆ (ಬೆಲೆಗಳು 15 ದಿನಗಳವರೆಗೆ ಮಾನ್ಯ). ಇಂದಿನ ಬೆಲೆಗಾಗಿ ಮತ್ತೆ ಆರಂಭಿಸಿ.',
    PACKAGE_QUOTE_USED:
      'ಆ ಬೆಲೆಯನ್ನು ಈಗಾಗಲೇ ಬುಕ್ ಮಾಡಲಾಗಿದೆ. ಇನ್ನೊಂದು ಕೆಲಸವನ್ನು ಬುಕ್ ಮಾಡಲು ಮತ್ತೆ ಆರಂಭಿಸಿ.',
    PACKAGE_QUOTE_NOT_FOUND: 'ನಮಗೆ ಆ ಬೆಲೆ ಸಿಗಲಿಲ್ಲ; ಮತ್ತೆ ಆರಂಭಿಸಿ.',
    PACKAGE_QUOTE_ELSEWHERE:
      'ಆ ಬೆಲೆ ಒಂದು ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಸೇರಿದ್ದು; ಕೆಲಸವನ್ನು ಬುಕ್ ಮಾಡಲು ಮತ್ತೆ ಆರಂಭಿಸಿ.',
    NOT_A_QUICK_JOB:
      'ಈ ಪ್ಯಾಕೇಜ್ ಅನ್ನು ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಬುಕ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ; ನಿಮಗೆ ಕರೆ ಮಾಡುವಂತೆ ನಮ್ಮನ್ನು ಕೇಳಿ.',
    SLOT_UNAVAILABLE: 'ಆ ಸಮಯ ಈಗ ಖಾಲಿ ಇಲ್ಲ; ಬೇರೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    START_IN_PAST: 'ಆ ಸಮಯ ಕಳೆದುಹೋಗಿದೆ; ಬೇರೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    SITE_STATE_UNKNOWN:
      'ಆ ವಿಳಾಸದಿಂದ ರಾಜ್ಯವನ್ನು ಗುರುತಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ; ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    VENDOR_NOT_MATCHED:
      'ಆ ಸಮಯದಲ್ಲಿ ಆ PIN ಕೋಡ್‌ಗೆ ಇನ್ನೂ ಯಾವುದೇ ವೃತ್ತಿಪರರು ಸೇವೆ ನೀಡುತ್ತಿಲ್ಲ; ಬೇರೆ ಸಮಯ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ನಿಮಗೆ ಕರೆ ಮಾಡುವಂತೆ ನಮ್ಮನ್ನು ಕೇಳಿ.',
    QUANTITY_OUT_OF_RANGE: 'ಆ ಪ್ರಮಾಣ ಈ ಪ್ಯಾಕೇಜ್‌ನ ವ್ಯಾಪ್ತಿಯ ಹೊರಗಿದೆ.',
    QUANTITY_INVALID: 'ಪ್ರಮಾಣವನ್ನು ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ, ಗರಿಷ್ಠ ಎರಡು ದಶಮಾಂಶ ಸ್ಥಾನಗಳೊಂದಿಗೆ.',
    PACKAGE_NOT_OFFERED: 'ಈ ಪ್ಯಾಕೇಜ್ ಆ ನಗರದಲ್ಲಿ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ.',
    PACKAGE_CHANGED: 'ಪ್ಯಾಕೇಜ್ ಈಗಷ್ಟೇ ಬದಲಾಗಿದೆ; ಹೊಸ ಬೆಲೆಗಾಗಿ ಮತ್ತೆ ಆರಂಭಿಸಿ.',
    material_quantity: 'ಪ್ರಮಾಣವನ್ನು ಪೂರ್ಣ ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ.',
    wanted_by: 'ಡೆಲಿವರಿ ದಿನಾಂಕವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ, ಅಥವಾ ಖಾಲಿ ಬಿಡಿ.',
    claim_text: 'ಹಾನಿಯನ್ನು ಒಂದೆರಡು ವಾಕ್ಯಗಳಲ್ಲಿ ವಿವರಿಸಿ.',
    claim_photos: 'ಹಾನಿಯ 1 ರಿಂದ 10 ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    claim_photo_type: 'ಫೋಟೋಗಳು JPEG, PNG, WebP ಅಥವಾ HEIC ಆಗಿರಬೇಕು, ಪ್ರತಿಯೊಂದೂ 15 MB ಗಿಂತ ಕಡಿಮೆ.',
    MEDIA_TOO_LARGE: 'ಆ ಫೋಟೋ 15 MB ಗಿಂತ ದೊಡ್ಡದಿದೆ; ಚಿಕ್ಕದೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    MEDIA_TYPE_NOT_ALLOWED:
      'ಫೋಟೋಗಳು JPEG, PNG, WebP ಅಥವಾ HEIC ಆಗಿರಬೇಕು, ಪ್ರತಿಯೊಂದೂ 15 MB ಗಿಂತ ಕಡಿಮೆ.',
    UNSUPPORTED_MEDIA_TYPE:
      'ಫೋಟೋಗಳು JPEG, PNG, WebP ಅಥವಾ HEIC ಆಗಿರಬೇಕು, ಪ್ರತಿಯೊಂದೂ 15 MB ಗಿಂತ ಕಡಿಮೆ.',
    LENGTH_REQUIRED: 'ಆ ಫೋಟೋವನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    UNAUTHENTICATED:
      'ನೀವು ಸೈನ್ ಔಟ್ ಆಗಿದ್ದೀರಿ; ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ ಮತ್ತು ಫೋಟೋವನ್ನು ಇನ್ನೊಮ್ಮೆ ಸೇರಿಸಿ.',
    forbidden:
      'ಆ ಫೋಟೋವನ್ನು ಇಲ್ಲಿಂದ ಅಪ್‌ಲೋಡ್ ಮಾಡಲು ಆಗಲಿಲ್ಲ; ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ ಮತ್ತು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    material_minimum:
      'ಒಂದು ಪ್ರಮಾಣ ಮಾರಾಟಗಾರರು ಮಾರುವ ಕನಿಷ್ಠ ಪ್ರಮಾಣಕ್ಕಿಂತ ಕಡಿಮೆ ಇದೆ; ನಿಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿ ಅದನ್ನು ಹೆಚ್ಚಿಸಿ.',
    PAYMENTS_UNAVAILABLE: 'ಪಾವತಿಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    LIST_ITEM_NOT_FOUND: 'ಆ ವಸ್ತು ಈಗ ನಿಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ; ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    claim_lines: 'ಯಾವ ವಸ್ತು ಎಷ್ಟು ಹಾನಿಯಾಗಿ ಬಂದಿದೆ ಎಂದು ತಿಳಿಸಿ.',
    upload_failed: 'ಆ ಫೋಟೋವನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    amc_not_offered:
      'ಈ ಪ್ಲಾನ್ ಆ ವಿಳಾಸದಲ್ಲಿ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ. ಬೇರೆ ಪ್ಲಾನ್ ಅಥವಾ ವಿಳಾಸವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    amc_price_changed:
      'ನೀವು ಆಯ್ಕೆ ಮಾಡುತ್ತಿರುವಾಗ ಪ್ಲಾನ್‌ನ ಬೆಲೆ ಬದಲಾಗಿದೆ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಹೊಸ ಬೆಲೆಯನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಖರೀದಿಸಿ.',
    PLAN_UNAVAILABLE: 'ಈ ಪ್ಲಾನ್ ಅನ್ನು ಈಗ ಮಾರಾಟ ಮಾಡಲಾಗುತ್ತಿಲ್ಲ.',
    PLAN_OVERLAPS:
      'ಈ ವಿಳಾಸಕ್ಕೆ ಆ ದಿನಾಂಕಗಳಿಗೆ ಈ ಸೇವೆಯ ಪ್ಲಾನ್ ಈಗಾಗಲೇ ಇದೆ. ಅದನ್ನು “ನಿಮ್ಮ AMC ಪ್ಲಾನ್‌ಗಳು” ಅಡಿಯಲ್ಲಿ ನೋಡಿ.',
    PAY_WITH_PLAN: 'ಈ ಭೇಟಿಯ ಪಾವತಿ ಅದರ AMC ಪ್ಲಾನ್ ಮೂಲಕ ಆಗುತ್ತದೆ; ಬದಲಿಗೆ ಪ್ಲಾನ್ ಅನ್ನು ಪಾವತಿಸಿ.',
    PAY_WITH_ORDER: 'ಈ ಅಳವಡಿಕೆಯ ಪಾವತಿ ಅದರ ಆರ್ಡರ್ ಮೂಲಕ ಆಗುತ್ತದೆ; ಬದಲಿಗೆ ಆರ್ಡರ್ ಅನ್ನು ಪಾವತಿಸಿ.',
    RENEWAL_EXISTS: 'ಈ ಪ್ಲಾನ್ ಅನ್ನು ಈಗಾಗಲೇ ನವೀಕರಿಸಲಾಗಿದೆ.',
    RENEWAL_CLOSED:
      'ನವೀಕರಣ ಪ್ಲಾನ್ ಮುಗಿಯುವ 30 ದಿನಗಳ ಮೊದಲು ತೆರೆಯುತ್ತದೆ ಮತ್ತು ಮುಗಿದ 30 ದಿನಗಳ ನಂತರ ಮುಚ್ಚುತ್ತದೆ.',
    NOT_RENEWABLE: 'ಈ ಪ್ಲಾನ್ ಅನ್ನು ನವೀಕರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    NOT_CANCELLABLE: 'ಈ ಪ್ಲಾನ್ ಅನ್ನು ಇನ್ನು ರದ್ದುಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    NOT_PAYABLE: 'ಈ ಪ್ಲಾನ್ ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿಲ್ಲ.',
    NOT_YET_OPEN: 'ಈ ಭೇಟಿಯ ಅವಧಿ ಇನ್ನೂ ತೆರೆದಿಲ್ಲ; ತೋರಿಸಿರುವ ದಿನಾಂಕದಿಂದ ಅದರ ಸಮಯವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    AFTER_PLAN_END: 'ಪ್ಲಾನ್‌ನ ಕೊನೆಯ ದಿನ ಅಥವಾ ಅದಕ್ಕಿಂತ ಮೊದಲಿನ ಸಮಯವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    amc_reason: 'ನೀವು ಏಕೆ ರದ್ದುಗೊಳಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ಕೆಲವು ಪದಗಳಲ್ಲಿ ನಮಗೆ ತಿಳಿಸಿ.',
    permit_paper_type:
      'ಕಾಗದ 10 MB ವರೆಗಿನ PDF, ಅಥವಾ 15 MB ವರೆಗಿನ ಫೋಟೋ (JPEG, PNG, WebP ಅಥವಾ HEIC) ಆಗಿರಬೇಕು.',
    PERMITS_OFF: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಪರವಾನಗಿ ಪಟ್ಟಿ ಈಗ ಕಾಗದಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳುತ್ತಿಲ್ಲ.',
    PERMIT_CLOSED:
      'ಈ ಪರವಾನಗಿ ಇನ್ನು ಕಾಗದಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ: ಅದು ಪ್ರಾಧಿಕಾರದ ಬಳಿ ಇದೆ ಅಥವಾ ಮುಗಿದಿದೆ.',
    PERMIT_FILE_TAKEN: 'ಆ ಫೈಲ್ ಈಗಾಗಲೇ ಬೇರೆಡೆ ಬಳಕೆಯಾಗಿದೆ. ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    PERMIT_FILES_FULL: 'ಈ ಪರವಾನಗಿಯಲ್ಲಿ ಇರಬಹುದಾದಷ್ಟು ಕಾಗದಗಳಿವೆ.',
    PERMIT_FILE_UNKNOWN: 'ಫೈಲ್ ಪೂರ್ತಿ ಅಪ್‌ಲೋಡ್ ಆಗಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    warranty_document_type: 'ದಾಖಲೆಗಳು PDF, JPEG ಅಥವಾ PNG ಆಗಿರಬೇಕು, ಪ್ರತಿಯೊಂದೂ 10 MB ಗಿಂತ ಕಡಿಮೆ.',
    STAGE_DOCUMENT_REJECTED: 'ಆ ಫೈಲ್ ಸ್ವೀಕಾರವಾಗಲಿಲ್ಲ; ಬೇರೆ ಫೈಲ್ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    STAGE_DOCUMENTS_LIMIT: 'ಈ ದಾಖಲೆಗೆ ಈಗಾಗಲೇ 10 ಫೈಲ್‌ಗಳಿವೆ; ಮೊದಲು ಅವುಗಳನ್ನು ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    STAGE_DOCUMENT_NOT_ASKED: 'ಈ ದಾಖಲೆಯನ್ನು ಈಗ ಕೇಳಲಾಗುತ್ತಿಲ್ಲ; ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ.',
    STAGE_DOCUMENT_FILE: 'ಆ ಫೈಲ್ ನಮಗೆ ತಲುಪಲಿಲ್ಲ; ಅದನ್ನು ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    STAGE_MILESTONE_INVALID: 'ಈ ದಾಖಲೆ ಈಗ ಬೇರೆ ಹಂತಕ್ಕೆ ಸೇರಿದೆ; ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ.',
    STAGE_CLOSED: 'ಈ ಕೆಲಸ ಮುಗಿದಿದೆ, ಆದ್ದರಿಂದ ಇದಕ್ಕೆ ಇನ್ನೇನೂ ಅಪ್‌ಲೋಡ್ ಆಗುವುದಿಲ್ಲ.',
    ENQUIRY_STATE: 'ಈ ವಿಚಾರಣೆ ಮುಂದೆ ಸಾಗಿದೆ; ಈಗಿನ ಸ್ಥಿತಿ ನೋಡಲು ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ.',
    ENQUIRY_FORBIDDEN: 'ಈ ವಿಚಾರಣೆಯಲ್ಲಿ ನೀವು ಇದನ್ನು ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    ENQUIRY_VISIT_BY_OPS: 'ಈ ಲೈನ್‌ನ ಭೇಟಿಗಳನ್ನು ನಮ್ಮ ತಂಡ ಬುಕ್ ಮಾಡುತ್ತದೆ; ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
    ENQUIRY_BOOKING_OPEN: 'ಒಂದು ಬುಕಿಂಗ್ ತೆರೆದಿದೆ; ಬದಲಿಗೆ ವಿಚಾರಣೆಯನ್ನು ರದ್ದುಗೊಳಿಸಿ.',
    ENQUIRY_AMOUNT_REFUSED: 'ಈ ಬುಕಿಂಗ್‌ನ ಮೊತ್ತವನ್ನು ಪಾಲುದಾರರು ನಿಗದಿಪಡಿಸುತ್ತಾರೆ.',
    ENQUIRY_AMOUNT_REQUIRED:
      'ಇದನ್ನು ಬುಕ್ ಮಾಡಲು ಇನ್ನೂ ಬೆಲೆ ಇಲ್ಲ; ಪಾಲುದಾರರು ಮೊತ್ತವನ್ನು ಕಳುಹಿಸುತ್ತಾರೆ.',
    ENQUIRY_MONEY_MODE_REFUSED: 'ಆಸ್ತಿ ಮಾರಾಟಕ್ಕೆ ಇಲ್ಲಿ ಯಾವುದೇ ಬುಕಿಂಗ್ ಹಣ ಪಡೆಯುವುದಿಲ್ಲ.',
    ENQUIRY_BOOKING_RELEASING:
      'ಹಣವನ್ನು ಈಗ ಪಾಲುದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುತ್ತಿದೆ, ಆದ್ದರಿಂದ ಬುಕಿಂಗ್ ಅನ್ನು ಇಲ್ಲಿ ರದ್ದುಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    ENQUIRY_EVENT_PENDING: 'ದಿನಾಂಕ ಇನ್ನೂ ಬರಬೇಕಿದೆ; ಅದರ ನಂತರ ವಿಚಾರಣೆ ಮುಚ್ಚುತ್ತದೆ.',
    ENQUIRY_EVENT_PASSED: 'ಬುಕಿಂಗ್ ದಿನಾಂಕ ಕಳೆದಿದೆ, ಆದ್ದರಿಂದ ಇದನ್ನು ಇಲ್ಲಿ ರದ್ದುಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    ENQUIRY_LINE_UNAVAILABLE: 'ಇದು ಈಗ ಲಭ್ಯವಿಲ್ಲ.',
    EVENT_DATE_INVALID: 'ಮುಂದೆ ಬರುವ ದಿನಾಂಕವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    PARTNER_HOURS_MISSING: 'ಪಾಲುದಾರರು ಇನ್ನೂ ಭೇಟಿಯ ಸಮಯ ನಿಗದಿಪಡಿಸಿಲ್ಲ; ಅವರು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತಾರೆ.',
    SUBMERCHANT_NOT_ACTIVE: 'ಪಾಲುದಾರರು ಇನ್ನೂ ಪಾವತಿ ಪಡೆಯಲು ಸಾಧ್ಯವಿಲ್ಲ; ಅವರು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತಾರೆ.',
    BOOKING_INVALID: 'ಆ ಸಮಯವನ್ನು ಬುಕ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ; ಬೇರೊಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    enquiry_form: 'ಫಾರ್ಮ್‌ನಲ್ಲಿ ಏನೋ ಬಿಟ್ಟುಹೋಗಿದೆ; ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಕಳುಹಿಸಿ.',
    enquiry_phone: 'ಕನಿಷ್ಠ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನಮೂದಿಸಿ.',
    enquiry_reason: 'ನೀವು ಏಕೆ ರದ್ದುಗೊಳಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ಕೆಲವು ಪದಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    enquiry_slot: 'ಖಾಲಿ ಸಮಯಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    enquiry_gone: 'ಈ ವಿಚಾರಣೆ ಅಥವಾ ಆಫರ್ ಈಗ ಇಲ್ಲ.',
    DOCUMENTS_INVALID: 'ಒಂದು ವಾರಂಟಿಯಲ್ಲಿ ನಿಮ್ಮ ಗರಿಷ್ಠ 5 ಫೈಲ್‌ಗಳನ್ನು ಇರಿಸಿ.',
    WARRANTY_VOID: 'ಈ ವಾರಂಟಿ ಇನ್ನು ಅನ್ವಯಿಸುವುದಿಲ್ಲ, ಆದ್ದರಿಂದ ಅದರ ದಾಖಲೆಗಳನ್ನು ಬದಲಾಯಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    request_text: 'ಏನು ತಪ್ಪಾಗಿದೆ ಎಂದು 3 ರಿಂದ 2,000 ಅಕ್ಷರಗಳಲ್ಲಿ ವಿವರಿಸಿ.',
    request_photos: 'ನೀವು ತೆಗೆದ ಗರಿಷ್ಠ 6 ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    request_photo_needed:
      'ಏನು ತಪ್ಪಾಗಿದೆಯೋ ಅದರ ಕನಿಷ್ಠ ಒಂದು ಫೋಟೋ ಸೇರಿಸಿ, ಮತ್ತು ಅದು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    request_note: 'ಇನ್ನೂ ಏನು ಸರಿಯಿಲ್ಲ ಎಂದು 3 ರಿಂದ 2,000 ಅಕ್ಷರಗಳಲ್ಲಿ ನಮಗೆ ತಿಳಿಸಿ.',
    request_void: 'ಈ ವಾರಂಟಿ ಇನ್ನು ಅನ್ವಯಿಸುವುದಿಲ್ಲ. ಇದು ತಪ್ಪು ಎಂದು ನಿಮಗೆ ಅನಿಸಿದರೆ ನಮಗೆ ಬರೆಯಿರಿ.',
    REQUEST_OPEN: 'ಈ ವಾರಂಟಿಗೆ ಈಗಾಗಲೇ ಒಂದು ವಿನಂತಿ ನಡೆಯುತ್ತಿದೆ; ಅದನ್ನು ಕೆಳಗೆ ಗಮನಿಸಿ.',
    PHOTOS_INVALID: 'ನೀವೇ ತೆಗೆದ ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    NOT_A_REVISIT: 'ಈ ವಿನಂತಿಗೆ ಬುಕ್ ಮಾಡಲು ಯಾವುದೇ ಮರುಭೇಟಿ ಇಲ್ಲ.',
    REQUEST_STATE: 'ಈ ವಿನಂತಿಗೆ ಆ ಹಂತ ಇನ್ನು ತೆರೆದಿಲ್ಲ; ಅದು ಎಲ್ಲಿದೆ ಎಂದು ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    NOT_PAID_WORK: 'ಇದು ಉಚಿತ ಕ್ಲೈಮ್; ಇದಕ್ಕೆ ಅದರ ಗುತ್ತಿಗೆದಾರರು ಅಥವಾ ಮಾರಾಟಗಾರರು ಉತ್ತರಿಸುತ್ತಾರೆ.',
    PACKAGE_INVALID: 'ಈ ವಾರಂಟಿಗೆ ಪಟ್ಟಿ ಮಾಡಿರುವ ಕೆಲಸಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    ALREADY_LISTED: 'ಆ ವಸ್ತು ಈಗಾಗಲೇ ನಿಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿದೆ; ಬದಲಿಗೆ ಅದರ ಪ್ರಮಾಣವನ್ನು ಬದಲಾಯಿಸಿ.',
    LIST_FULL: 'ನಿಮ್ಮ ಪಟ್ಟಿ ತುಂಬಿದೆ; ಮೊದಲು ಏನನ್ನಾದರೂ ತೆಗೆದುಹಾಕಿ.',
    PROJECT_NOT_CONTRACTED: 'ಕೆಲಸ ನಡೆಯುತ್ತಿರುವಾಗ ಮಾತ್ರ ಸಾಮಗ್ರಿಗಳನ್ನು ಆರ್ಡರ್ ಮಾಡಬಹುದು.',
    VARIANT_NOT_FOUND: 'ಆ ವಸ್ತು ಈಗ ಮಾರಾಟದಲ್ಲಿಲ್ಲ.',
    NOT_OFFERED:
      'ಮಾರಾಟಗಾರರು ಈ ವಸ್ತುಗಳಲ್ಲಿ ಒಂದನ್ನು ಇನ್ನು ನೀಡುತ್ತಿಲ್ಲ; ನಿಮ್ಮ ಪಟ್ಟಿಯನ್ನು ಮತ್ತೆ ಪರಿಶೀಲಿಸಿ.',
    ORDER_LINES_INVALID:
      'ಒಂದು ಪ್ರಮಾಣ ಮಾರಾಟಗಾರರು ಮಾರುವ ಕನಿಷ್ಠ ಪ್ರಮಾಣಕ್ಕಿಂತ ಕಡಿಮೆ ಇದೆ; ನಿಮ್ಮ ಪಟ್ಟಿಯನ್ನು ಪರಿಶೀಲಿಸಿ.',
    SELLER_INELIGIBLE:
      'ಈ ಮಾರಾಟಗಾರರು ಈಗ ಆರ್ಡರ್‌ಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳಲು ಸಾಧ್ಯವಿಲ್ಲ; ಬೇರೊಬ್ಬರನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    SUPPLIER_ADDRESS_MISSING:
      'ಈ ಮಾರಾಟಗಾರರು ಈಗ ಆರ್ಡರ್‌ಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳಲು ಸಾಧ್ಯವಿಲ್ಲ; ಬೇರೊಬ್ಬರನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    TAX_RATE_MISSING:
      'ಈ ವಸ್ತುಗಳಲ್ಲಿ ಒಂದನ್ನು ಇನ್ನೂ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಲು ಸಾಧ್ಯವಿಲ್ಲ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    SITE_NOT_FOUND: 'ನಮಗೆ ಸೈಟ್ ವಿಳಾಸ ಸಿಗಲಿಲ್ಲ; ಮುಂದುವರಿಯಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    DATE_INVALID: 'ಇಂದಿನಿಂದ ಮುಂದಿನ ಡೆಲಿವರಿ ದಿನಾಂಕವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    ORDER_NOT_PAYABLE: 'ಈ ಆರ್ಡರ್ ಇನ್ನು ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿಲ್ಲ.',
    ORDER_NOT_CANCELLABLE: 'ಈ ಆರ್ಡರ್ ಅನ್ನು ಈಗ ರದ್ದುಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    ORDER_INVOICED:
      'ಮಾರಾಟಗಾರರು ಈ ಆರ್ಡರ್‌ಗೆ ಈಗಾಗಲೇ ಇನ್‌ವಾಯ್ಸ್ ಮಾಡಿದ್ದಾರೆ; ಇದನ್ನು ರದ್ದುಗೊಳಿಸಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    ORDER_INVALID_STATE: 'ಈ ಆರ್ಡರ್‌ಗೆ ಆ ಹಂತ ಇನ್ನು ತೆರೆದಿಲ್ಲ; ಅದು ಎಲ್ಲಿದೆ ಎಂದು ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    CLAIM_WINDOW_CLOSED:
      'ಡೆಲಿವರಿಯನ್ನು ದೃಢೀಕರಿಸಿದ 48 ಗಂಟೆಗಳೊಳಗೆ ಮತ್ತು ಮಾರಾಟಗಾರರಿಗೆ ಪಾವತಿಯಾಗುವ ಮೊದಲು ಹಾನಿಯನ್ನು ತಿಳಿಸಬಹುದು; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    CLAIM_LINES_INVALID: 'ತಲುಪಿದ ಪ್ರಮಾಣಕ್ಕಿಂತ ಹೆಚ್ಚನ್ನು ಕ್ಲೈಮ್ ಮಾಡಬೇಡಿ.',
    CLAIM_PHOTOS_INVALID: 'ನಿಮ್ಮ ಫೋಟೋಗಳನ್ನು ಲಗತ್ತಿಸಲು ಆಗಲಿಲ್ಲ; ಅವುಗಳನ್ನು ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    ORDER_CLAIMED: 'ಈ ಆರ್ಡರ್‌ಗೆ ಈಗಾಗಲೇ ಒಂದು ಕ್ಲೈಮ್ ತೆರೆದಿದೆ.',
    ORDER_RELEASED: 'ಈ ಆರ್ಡರ್‌ನ ಹಣವನ್ನು ಈಗಾಗಲೇ ಮಾರಾಟಗಾರರಿಗೆ ಪಾವತಿಸಲಾಗಿದೆ; ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    site_contact: 'ಸರಕು ಸ್ವೀಕರಿಸುವ ವ್ಯಕ್ತಿಯ ಹೆಸರು ಮತ್ತು 10 ಅಂಕೆಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.',
    OUT_OF_STOCK:
      'ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುತ್ತಿರುವಾಗ ಒಂದು ವಸ್ತು ಮಾರಾಟವಾಗಿ ಮುಗಿದಿದೆ; ಅದನ್ನು ಕೆಳಗೆ ಗುರುತಿಸಲಾಗಿದೆ.',
    CART_INVALID:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿರುವ ಕೆಲವನ್ನು ಈಗಿರುವಂತೆ ಖರೀದಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಪ್ರತಿ ಸಮಸ್ಯೆಯನ್ನು ಕೆಳಗೆ ತೋರಿಸಲಾಗಿದೆ.',
    CART_EMPTY: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಖಾಲಿಯಾಗಿದೆ.',
    SAMPLE_OUT_OF_STOCK:
      'ನಿಮ್ಮ ಬಾಕ್ಸ್‌ನಲ್ಲಿರುವ ಒಂದು ಸ್ಯಾಂಪಲ್ ಈಗಷ್ಟೇ ಖಾಲಿಯಾಗಿದೆ; ಅದನ್ನು ತೆಗೆದುಹಾಕಿ ಮತ್ತೆ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    SAMPLE_PENDING:
      'ನಿಮ್ಮ ಬಾಕ್ಸ್‌ನಲ್ಲಿರುವ ಒಂದು ಸ್ಯಾಂಪಲ್ ಈಗಾಗಲೇ ಇನ್ನೊಂದು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಅದಕ್ಕೆ ಪಾವತಿಸಿ, ಅಥವಾ ಅದು ರದ್ದಾಗಲು ಸುಮಾರು 30 ನಿಮಿಷ ಕಾಯಿರಿ.',
    SAMPLE_OWN_SELLER:
      'ನಿಮ್ಮ ಬಾಕ್ಸ್‌ನಲ್ಲಿ ನೀವು ಸೇರಿರುವ ಮಾರಾಟಗಾರರ ಸ್ಯಾಂಪಲ್ ಇದೆ; ಚೆಕ್‌ಔಟ್ ಮಾಡಲು ಅದನ್ನು ತೆಗೆದುಹಾಕಿ. ಸ್ಯಾಂಪಲ್‌ಗಳು ಬೇರೆ ಮಾರಾಟಗಾರರ ಗ್ರಾಹಕರಿಗಾಗಿ.',
    NOT_SERVICEABLE:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿರುವ ಒಂದು ವಸ್ತುವನ್ನು ನಾವು ಆ ವಿಳಾಸಕ್ಕೆ ಇನ್ನೂ ತಲುಪಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಅದನ್ನು ಕೆಳಗೆ ಗುರುತಿಸಲಾಗಿದೆ.',
    PICKUP_CONTACT_MISSING:
      'ಒಬ್ಬ ಮಾರಾಟಗಾರರು ಇನ್ನೂ ಕೊರಿಯರ್‌ಗೆ ವಸ್ತುವನ್ನು ಹಸ್ತಾಂತರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಅದನ್ನು ಕೆಳಗೆ ಗುರುತಿಸಲಾಗಿದೆ.',
    LOGISTICS_UNAVAILABLE:
      'ಡೆಲಿವರಿ ಶುಲ್ಕಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    PROMOTION_EXHAUSTED:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದ್ದ ಒಂದು ಆಫರ್ ಈಗಷ್ಟೇ ಮುಗಿದಿದೆ, ಆದ್ದರಿಂದ ಅದು ಇನ್ನು ಅನ್ವಯಿಸುವುದಿಲ್ಲ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ; ಪಾವತಿಸುವ ಮೊದಲು ಕೆಳಗಿನ ಹೊಸ ಮೊತ್ತವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    PRICE_CHANGED:
      'ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುತ್ತಿರುವಾಗ ಬೆಲೆ ಬದಲಾಗಿದೆ: ಒಂದು ಆಫರ್ ಮುಗಿದಿದೆ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ. ಕೆಳಗಿನ ಮೊತ್ತವನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ.',
    shop_payment_lapsed:
      'ಪಾವತಿಸುವ ಸಮಯ ಮುಗಿದಿದೆ. ಯಾವುದೇ ಹಣ ಕಡಿತವಾಗಿಲ್ಲ, ಮತ್ತು ನಿಮ್ಮ ವಸ್ತುಗಳು ಇನ್ನೂ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ.',
    INTENT_PAID:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಈಗಷ್ಟೇ ಪಾವತಿಯಾಗಿದೆ, ಆದ್ದರಿಂದ ಅದನ್ನು ರದ್ದುಗೊಳಿಸಿಲ್ಲ. ನೋಡಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    PAYMENT_PROCESSING:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಪಾವತಿ ಈಗಷ್ಟೇ ಬಂದಿದೆ ಮತ್ತು ಅದನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ. ಒಂದು ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    CHECKOUT_PAID:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಪಾವತಿಯಾಗಿದೆ. ಬದಲಿಗೆ ಕೆಳಗೆ ಮಾರಾಟಗಾರರ ಭಾಗವನ್ನು, ಅದು ರವಾನೆಯಾಗುವ ಮೊದಲು, ರದ್ದುಗೊಳಿಸಿ.',
    ORDER_DISPATCHED: 'ಇದು ಈಗಾಗಲೇ ಮಾರಾಟಗಾರರಿಂದ ಹೊರಟಿದೆ; ಬದಲಿಗೆ ಅದು ತಲುಪಿದ ನಂತರ ಹಿಂದಿರುಗಿಸಿ.',
    ORDER_RETURNED: 'ಈ ಆರ್ಡರ್‌ಗೆ ಈಗಾಗಲೇ ಹಿಂದಿರುಗಿಸುವಿಕೆ ಅಥವಾ ಕ್ಲೈಮ್ ಇದೆ.',
    RETURN_WINDOW_CLOSED:
      'ಈ ಆರ್ಡರ್ ಅನ್ನು ಹಿಂದಿರುಗಿಸುವ 7 ದಿನಗಳು ಮುಗಿದಿವೆ; ಏನಾದರೂ ತಪ್ಪಾಗಿದ್ದರೆ ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    RETURN_PHOTOS_INVALID:
      'ಸರಕಿನ ನೀವು ತೆಗೆದ ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    RETURN_PICKED_UP: 'ಸರಕನ್ನು ತೆಗೆದುಕೊಂಡು ಹೋಗಲಾಗಿದೆ, ಆದ್ದರಿಂದ ಹಿಂದಿರುಗಿಸುವಿಕೆ ಮುಂದುವರಿಯುತ್ತದೆ.',
    RETURN_QUANTITY_INVALID:
      'ಅದು ಆ ಸಾಲಿನಲ್ಲಿ ಹಿಂದಿರುಗಿಸಲು ಅಥವಾ ಕ್ರೆಡಿಟ್‌ಗೆ ಉಳಿದಿರುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು.',
    RETURN_LIMIT:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಆಗಬಹುದಾದಷ್ಟು ಹಿಂದಿರುಗಿಸುವಿಕೆಗಳು ಆಗಿವೆ; ಏನಾದರೂ ತಪ್ಪಾಗಿದ್ದರೆ ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    RETURN_CHANGED:
      'ಈ ನಡುವೆ ಈ ಆರ್ಡರ್‌ನ ಹಿಂದಿರುಗಿಸುವಿಕೆಗಳು ಬದಲಾಗಿವೆ; ಮತ್ತೆ ನೋಡಿ ಮತ್ತು ಇನ್ನೊಮ್ಮೆ ಪ್ರಯತ್ನಿಸಿ.',
    RETURN_OPEN:
      'ಈ ಆರ್ಡರ್‌ನ ಒಂದು ಹಿಂದಿರುಗಿಸುವಿಕೆ ಅಥವಾ ಕ್ರೆಡಿಟ್ ನಡೆಯುತ್ತಿದೆ; ಮೊದಲು ಅದು ಮುಗಿಯುವವರೆಗೆ ಕಾಯಿರಿ.',
    return_reason: 'ನೀವು ಇದನ್ನು ಏಕೆ ಹಿಂದಿರುಗಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ಆಯ್ಕೆ ಮಾಡಿ.',
    return_text: 'ಏನು ತಪ್ಪಾಗಿದೆ ಎಂದು ಒಂದೆರಡು ವಾಕ್ಯಗಳಲ್ಲಿ ವಿವರಿಸಿ.',
    return_photos: 'ಸರಕಿನ 1 ರಿಂದ 10 ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಿ, ಮತ್ತು ಅವು ಅಪ್‌ಲೋಡ್ ಆಗುವವರೆಗೆ ಕಾಯಿರಿ.',
    return_lines:
      'ಯಾವ ವಸ್ತುವನ್ನು ಎಷ್ಟು ಹಿಂದಿರುಗಿಸುತ್ತಿದ್ದೀರಿ ಎಂದು ತಿಳಿಸಿ, ತಲುಪಿದ್ದಕ್ಕಿಂತ ಹೆಚ್ಚಿಲ್ಲದಂತೆ.',
    address_fields:
      '6 ಅಂಕೆಗಳ PIN ಕೋಡ್‌ನೊಂದಿಗೆ ವಿಳಾಸ ನೀಡಿ, ಮತ್ತು ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಸೇರಿಸಿದರೆ ಅದು 10 ಅಂಕೆಗಳದ್ದಾಗಿರಲಿ.',
    ADDRESS_IN_USE:
      'ಆ ವಿಳಾಸವನ್ನು ತೆರೆದಿರುವ ಆರ್ಡರ್ ಅಥವಾ ಪ್ರಾಜೆಕ್ಟ್ ಬಳಸುತ್ತಿದೆ, ಆದ್ದರಿಂದ ಅದು ಉಳಿಯುತ್ತದೆ.',
    review_rating: '1 ರಿಂದ 5 ನಕ್ಷತ್ರಗಳಲ್ಲಿ ಆಯ್ಕೆ ಮಾಡಿ.',
    review_text: 'ವಿಮರ್ಶೆಯನ್ನು 2,000 ಅಕ್ಷರಗಳಿಗಿಂತ ಕಡಿಮೆ ಇರಿಸಿ.',
    review_name: 'ನಿಮ್ಮ ವಿಮರ್ಶೆಯೊಂದಿಗೆ ತೋರಿಸಬೇಕಾದ ಹೆಸರನ್ನು ನೀಡಿ, 2 ರಿಂದ 40 ಅಕ್ಷರಗಳು.',
    review_photos: 'ಒಂದು ವಿಮರ್ಶೆಗೆ ಇಷ್ಟು ಫೋಟೋಗಳನ್ನು ಸೇರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಕಡಿಮೆ ಇರಿಸಿ.',
    REVIEW_NOT_ELIGIBLE: 'ಕೆಲಸ ಮುಗಿದ ನಂತರವೇ ಇದನ್ನು ವಿಮರ್ಶಿಸಬಹುದು.',
    feedback_rating: '1 ರಿಂದ 5 ನಕ್ಷತ್ರಗಳಲ್ಲಿ ಆಯ್ಕೆ ಮಾಡಿ.',
    feedback_comment: 'ಅಭಿಪ್ರಾಯವನ್ನು 500 ಅಕ್ಷರಗಳಿಗಿಂತ ಕಡಿಮೆ ಇರಿಸಿ.',
    FEEDBACK_NOT_OPEN: 'ಕೆಲಸದ ಹಣ ಬಿಡುಗಡೆಯಾದ ನಂತರ ನೀವು ನಮಗೆ ರೇಟಿಂಗ್ ನೀಡಬಹುದು.',
    FEEDBACK_EXISTS: 'ಇದಕ್ಕಾಗಿ ನೀವು ಈಗಾಗಲೇ ನಮಗೆ ರೇಟಿಂಗ್ ನೀಡಿದ್ದೀರಿ. ಧನ್ಯವಾದಗಳು.',
    PHOTO_NOT_YOURS: 'ನೀವೇ ಅಪ್‌ಲೋಡ್ ಮಾಡಿದ ಫೋಟೋಗಳನ್ನು ಮಾತ್ರ ಸೇರಿಸಿ.',
    support_subject: 'ವಿನಂತಿಗೆ ಚಿಕ್ಕ ಶೀರ್ಷಿಕೆ ನೀಡಿ, 3 ರಿಂದ 200 ಅಕ್ಷರಗಳು.',
    support_message: 'ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ಬರೆಯಿರಿ, ಗರಿಷ್ಠ 4,000 ಅಕ್ಷರಗಳು.',
    support_score: '1 ರಿಂದ 5 ರಲ್ಲಿ ಆಯ್ಕೆ ಮಾಡಿ.',
    support_comment: 'ಅಭಿಪ್ರಾಯವನ್ನು 1,000 ಅಕ್ಷರಗಳಿಗಿಂತ ಕಡಿಮೆ ಇರಿಸಿ.',
    LINK_NOT_FOUND: 'ನಿಮ್ಮದೇ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಅಥವಾ ಆರ್ಡರ್‌ಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    TICKET_CLOSED:
      'ಈ ವಿನಂತಿಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ. ಹೊಸ ವಿನಂತಿಯನ್ನು ತೆರೆಯಿರಿ, ನಾವು ಅದನ್ನು ನೋಡಿಕೊಳ್ಳುತ್ತೇವೆ.',
    TICKET_NOT_RESOLVED: 'ವಿನಂತಿ ಪರಿಹಾರವಾದ ನಂತರ ನೀವು ನಮ್ಮ ಸಹಾಯಕ್ಕೆ ರೇಟಿಂಗ್ ನೀಡಬಹುದು.',
    ALREADY_RATED: 'ನೀವು ಈ ವಿನಂತಿಗೆ ಈಗಾಗಲೇ ರೇಟಿಂಗ್ ನೀಡಿದ್ದೀರಿ.',
    trade_name: 'ವ್ಯಾಪಾರದ ಕಾನೂನುಬದ್ಧ ಹೆಸರನ್ನು ಅದರ PAN ನಲ್ಲಿರುವಂತೆ ನೀಡಿ.',
    trade_closed: 'ನಿಮ್ಮ ಟ್ರೇಡ್ ಖಾತೆಯ ಸಂಸ್ಥೆಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ; ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯಲು ನಮಗೆ ಬರೆಯಿರಿ.',
    DRAFT_LINK_INVALID:
      'ಈ ಲಿಂಕ್‌ನ ಅವಧಿ ಮುಗಿದಿದೆ ಅಥವಾ ಅದನ್ನು ಬದಲಾಯಿಸಲಾಗಿದೆ. ಹೊಸದನ್ನು ಪಡೆಯಲು WhatsApp ನಲ್ಲಿ TRADE ಎಂದು ಕಳುಹಿಸಿ.',
    DRAFT_CLAIMED:
      'ಈ ಲಿಂಕ್ ಅನ್ನು ಬೇರೆಯವರು ಮೊದಲು ತೆರೆದಿದ್ದಾರೆ. ಹೊಸದಕ್ಕಾಗಿ WhatsApp ನಲ್ಲಿ TRADE ಎಂದು ಕಳುಹಿಸಿ.',
    DRAFT_NOT_FOUND: 'ಆ WhatsApp ಅರ್ಜಿ ಇನ್ನು ತೆರೆದಿಲ್ಲ; ಬದಲಿಗೆ ಫಾರ್ಮ್ ಭರ್ತಿ ಮಾಡಿ.',
    DRAFT_KIND_MISMATCH: 'ಆ WhatsApp ಅರ್ಜಿ ಟ್ರೇಡ್ ಖಾತೆಗಾಗಿ ಅಲ್ಲ.',
    draft_kind:
      'ಈ ಲಿಂಕ್ ಬೇರೆ ರೀತಿಯ ಅರ್ಜಿಗಾಗಿ ಇದೆ; WhatsApp ನಲ್ಲಿ ಹೆಸರಿಸಿರುವ ಆ್ಯಪ್‌ನಲ್ಲಿ ಇದನ್ನು ತೆರೆಯಿರಿ.',
    trade_type: 'ಇದು ಯಾವ ರೀತಿಯ ವ್ಯಾಪಾರ ಎಂದು ಆಯ್ಕೆ ಮಾಡಿ.',
    trade_profession: 'ವ್ಯಾಪಾರ ಏನು ಮಾಡುತ್ತದೆ ಎಂದು ಆಯ್ಕೆ ಮಾಡಿ.',
    trade_pan: 'ವ್ಯಾಪಾರದ 10 ಅಕ್ಷರಗಳ PAN ನೀಡಿ, ಉದಾ. ABCDE1234F.',
    trade_gstin: '15 ಅಕ್ಷರಗಳ GSTIN ನೀಡಿ, ಅಥವಾ ವ್ಯಾಪಾರ GST ಗೆ ನೋಂದಾಯಿತವಾಗಿಲ್ಲ ಎಂದು ತಿಳಿಸಿ.',
    trade_address: 'GST ನೋಂದಣಿಯ ವಿಳಾಸವನ್ನು ಎರಡು ಅಕ್ಷರಗಳ ರಾಜ್ಯ ಕೋಡ್ ಮತ್ತು PIN ಕೋಡ್‌ನೊಂದಿಗೆ ನೀಡಿ.',
    APPLICATION_INVALID:
      'ಏನೋ ಹೊಂದಾಣಿಕೆಯಾಗುತ್ತಿಲ್ಲ: PAN ವ್ಯಾಪಾರದ್ದಾಗಿರಬೇಕು, ಮತ್ತು GSTIN ಅದೇ PAN ಮೇಲೆ ನೀಡಲಾಗಿರಬೇಕು.',
    APPLICATION_INCOMPLETE:
      'ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ; ನಮಗೆ ಇನ್ನೂ ಎಲ್ಲವನ್ನೂ ಪರಿಶೀಲಿಸಲು ಆಗಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    PAN_INVALID: 'ಸರ್ಕಾರಿ ದಾಖಲೆಗಳಲ್ಲಿ ಆ PAN ಇಲ್ಲ; ಅದನ್ನು ಪರಿಶೀಲಿಸಿ.',
    GSTIN_NOT_ACTIVE: 'ಸರ್ಕಾರಿ ದಾಖಲೆಗಳಲ್ಲಿ ಆ GSTIN ಸಕ್ರಿಯವಾಗಿಲ್ಲ; ಅದನ್ನು ಪರಿಶೀಲಿಸಿ.',
    PROVIDER_UNAVAILABLE:
      'ನಾವು ಈಗ PAN ಮತ್ತು GST ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ; ಕೆಲವು ನಿಮಿಷಗಳ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    PARTY_LOCKED: 'ನಿಮ್ಮ ಅರ್ಜಿ ನಮ್ಮ ಬಳಿ ಇದೆ; ಅದನ್ನು ಬದಲಾಯಿಸಲು ನಮಗೆ ಬರೆಯಿರಿ.',
    NETWORK_KIND_INVALID: 'ನಿಮ್ಮ ಟ್ರೇಡ್ ಖಾತೆಯಲ್ಲಿ ಏನೋ ತಪ್ಪಾಗಿದೆ; ರಿಫ್ರೆಶ್ ಮಾಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    NOT_A_MEMBER: 'ನೀವು ಸೇರಿರುವ ವ್ಯಾಪಾರಕ್ಕಾಗಿ ಮಾತ್ರ ಖರೀದಿಸಬಹುದು.',
    BUYER_NOT_VERIFIED:
      'ನೀವು ಖರೀದಿಸುತ್ತಿರುವ ವ್ಯಾಪಾರ ಈಗ ಪರಿಶೀಲಿತವಾಗಿಲ್ಲ. ನಿಮಗಾಗಿ ಖರೀದಿಸಿ, ಅಥವಾ ನಮಗೆ ಬರೆಯಿರಿ.',
    points_whole: 'ಬಳಸಬೇಕಾದ ಪಾಯಿಂಟ್‌ಗಳನ್ನು ಪೂರ್ಣ ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ.',
    POINTS_TOO_FEW: 'ಒಂದು ಕೂಪನ್‌ಗೆ ಇವು ಕಡಿಮೆ ಪಾಯಿಂಟ್‌ಗಳು; ಕನಿಷ್ಠ ಸಂಖ್ಯೆಯನ್ನು ಕೆಳಗೆ ತೋರಿಸಲಾಗಿದೆ.',
    POINTS_SHORT: 'ನಿಮ್ಮ ವ್ಯಾಪಾರದ ಬಳಿ ಈಗ ಅಷ್ಟು ಪಾಯಿಂಟ್‌ಗಳಿಲ್ಲ; ಅದರ ಬಾಕಿಯನ್ನು ಕೆಳಗೆ ತೋರಿಸಲಾಗಿದೆ.',
    REFERRAL_NOT_FOR_ORG: 'ರೆಫರಲ್‌ಗಳು ಟ್ರೇಡ್ ಖಾತೆಗಳಿಗಾಗಿ; ರಿಫ್ರೆಶ್ ಮಾಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    label_long: 'ಕ್ಲೈಂಟ್ ಮತ್ತು ಪ್ರಾಜೆಕ್ಟ್ ಪ್ರತಿಯೊಂದನ್ನೂ 60 ಅಕ್ಷರಗಳೊಳಗೆ ಇರಿಸಿ.',
    PICKUP_NOT_OFFERED:
      'ನೀವು ನೇರವಾಗಿ ಪಡೆಯಲು ಆಯ್ಕೆ ಮಾಡಿದ ಮಾರಾಟಗಾರರಲ್ಲಿ ಒಬ್ಬರು ಈ ಕಾರ್ಟ್‌ಗೆ ಇನ್ನು ಪಿಕಪ್ ನೀಡುತ್ತಿಲ್ಲ; ಮತ್ತೆ ಆಯ್ಕೆ ಮಾಡಿ.',
    PICKUP_UNAVAILABLE: 'ಸ್ಟೋರ್ ಪಿಕಪ್ ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    SHARED_TRIP_UNAVAILABLE:
      'ಈ ಆರ್ಡರ್‌ಗೆ ಒಂದೇ ಹಂಚಿದ ವಾಹನ ಇನ್ನು ಲಭ್ಯವಿಲ್ಲ; ಅದಿಲ್ಲದೆ ಮತ್ತೆ ತೋರಿಸಲಾಗಿದೆ.',
    SHARED_TRIP_CHANGED:
      'ನೀವು ನೋಡಿದ ನಂತರ ಹಂಚಿದ ವಾಹನದ ಸಾಗಣೆ ವೆಚ್ಚ ಬದಲಾಗಿದೆ; ಪಾವತಿಸುವ ಮೊದಲು ಮತ್ತೆ ನೋಡಿ.',
    TRANSPORT_UNAVAILABLE:
      'ಮಾರಾಟಗಾರರ ಸಾಮಾನು ತರಲು ನೀವು ಆರಿಸಿದ ಮಾರ್ಗ ಈಗ ಲಭ್ಯವಿಲ್ಲ; ಬೇರೆಯದನ್ನು ಆರಿಸಿ.',
    TRANSPORT_CHANGED:
      'ನೀವು ನೋಡಿದ ನಂತರ ಮಾರಾಟಗಾರರ ಸಾಮಾನು ತರುವ ಬೆಲೆ ಬದಲಾಗಿದೆ; ಪಾವತಿಸುವ ಮೊದಲು ಮತ್ತೆ ನೋಡಿ.',
    TRANSPORT_INVALID: 'ಆ ವಿತರಣೆಗೆ ಮಾರಾಟಗಾರರು ನೀಡುವ ಮಾರ್ಗಗಳಲ್ಲಿ ಒಂದನ್ನು ಆರಿಸಿ.',
    TRANSPORT_CHANGE_NOT_ALLOWED:
      'ಮಾರಾಟಗಾರರ ಸ್ವಂತ ವಿತರಣೆ ಅಥವಾ ಅವರ ಟ್ರಕ್‌ಗಳನ್ನು ಮಾತ್ರ ಬದಲಿಸಬಹುದು; ಕೊರಿಯರ್ ಅಥವಾ ಪಿಕಪ್ ಅಲ್ಲ.',
    TRANSPORT_CHANGE_OPEN:
      'ಒಂದು ಬದಲಾವಣೆ ಈಗಾಗಲೇ ಮಾರಾಟಗಾರರಿಗಾಗಿ ಕಾಯುತ್ತಿದೆ; ಮೊದಲು ಅದನ್ನು ಹಿಂಪಡೆಯಿರಿ.',
    TRANSPORT_CHANGE_LIMIT: 'ಈ ಆರ್ಡರ್‌ಗೆ ಅನುಮತಿಸಿದ ಎಲ್ಲಾ ಬದಲಾವಣೆಗಳನ್ನು ನೀವು ಕೇಳಿದ್ದೀರಿ.',
    TRANSPORT_VERSION_CHANGED: 'ಈ ನಡುವೆ ಈ ಆರ್ಡರ್ ಹೇಗೆ ಬರುತ್ತದೆ ಎಂಬುದು ಬದಲಾಗಿದೆ; ಮತ್ತೆ ನೋಡಿ.',
    TRANSPORT_CHANGE_DECIDED: 'ಮಾರಾಟಗಾರರು ಆ ಕೋರಿಕೆಗೆ ಈಗಾಗಲೇ ಉತ್ತರಿಸಿದ್ದಾರೆ.',
    PICKUP_CODE_LIMIT:
      'ಈ ಆರ್ಡರ್‌ನ ಎಲ್ಲಾ ಕೋಡ್‌ಗಳನ್ನು ಬಳಸಲಾಗಿದೆ; ನಮಗೆ ಬರೆಯಿರಿ, ಅದನ್ನು ಪಡೆಯಲು ನಾವು ನಿಮಗೆ ಸಹಾಯ ಮಾಡುತ್ತೇವೆ.',
    NOT_A_PICKUP: 'ಈ ಆರ್ಡರ್ ಅನ್ನು ನಿಮಗೆ ತಲುಪಿಸಲಾಗುತ್ತದೆ, ಸ್ಟೋರ್‌ನಿಂದ ಪಡೆಯುವುದಲ್ಲ.',
    MONTH_INVALID: 'ಪಟ್ಟಿಯಿಂದ ಒಂದು ತಿಂಗಳನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    statement_owners_only:
      'ವ್ಯಾಪಾರದ ಸ್ಟೇಟ್‌ಮೆಂಟ್ ಅನ್ನು ಅದರ ಮಾಲೀಕರು ಮಾತ್ರ ನೋಡಬಹುದು; ನೀವು ಮಾಲೀಕರಾಗಿರುವ ವ್ಯಾಪಾರವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ, ಅಥವಾ ಅದರ ಮಾಲೀಕರನ್ನು ಕೇಳಿ.',
    CHECKOUT_NOT_EDITABLE:
      'ಈ ಆರ್ಡರ್ ಅನ್ನು ಇನ್ನು ಬದಲಾಯಿಸಲು ಆಗುವುದಿಲ್ಲ: ಅದಕ್ಕೆ ಪಾವತಿಯಾಗಿದೆ, ಅದನ್ನು ಬಿಡಲಾಗಿದೆ, ಅಥವಾ ಇಲ್ಲಿ ಬದಲಾಯಿಸಲಾಗದ ರೀತಿಯಲ್ಲಿ ಖರೀದಿಸಲಾಗಿದೆ.',
    EDIT_INVALID:
      'ಪ್ರಮಾಣಗಳನ್ನು ಪರಿಶೀಲಿಸಿ: ಕನಿಷ್ಠ ಒಂದನ್ನು ಬದಲಾಯಿಸಿ, ಕನಿಷ್ಠ ಒಂದು ಸಾಲನ್ನು ಉಳಿಸಿ, ಮತ್ತು 10,000 ವರೆಗಿನ ಪೂರ್ಣ ಸಂಖ್ಯೆಗಳನ್ನು ಬಳಸಿ.',
    NOTHING_PAID: 'ಈ ಆರ್ಡರ್‌ಗೆ ರಸೀದಿ ನೀಡಲು ಇನ್ನೂ ಯಾವ ಪಾವತಿಯೂ ಇಲ್ಲ.',
    receipt_pdf_failed: 'ರಸೀದಿ PDF ಸಿದ್ಧಪಡಿಸಲು ಆಗಲಿಲ್ಲ; ಅದನ್ನು ಮತ್ತೆ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ.',
    REQUEST_LIMIT:
      'ಅನುಮತಿಸಿದಷ್ಟು ಉತ್ಪನ್ನ ವಿನಂತಿಗಳು ಈಗಾಗಲೇ ಕಾಯುತ್ತಿವೆ; ನಾವು ಶೀಘ್ರದಲ್ಲೇ ಉತ್ತರಿಸುತ್ತೇವೆ.',
    LINK_INVALID: 'https:// ನಿಂದ ಆರಂಭವಾಗುವ ಲಿಂಕ್ ನೀಡಿ, ಅಥವಾ ಖಾಲಿ ಬಿಡಿ.',
    CATEGORY_NOT_FOUND: 'ಪಟ್ಟಿಯಿಂದ ಒಂದು ವರ್ಗವನ್ನು ಆರಿಸಿ, ಅಥವಾ ಖಾಲಿ ಬಿಡಿ.',
    product_request_invalid:
      'ಉತ್ಪನ್ನದ ಹೆಸರನ್ನು 3 ರಿಂದ 120 ಅಕ್ಷರಗಳಲ್ಲಿ ಬರೆಯಿರಿ; ವಿವರಗಳನ್ನು 1,000 ಕ್ಕಿಂತ ಕಡಿಮೆ ಇಡಿ.',
    statement_pdf_failed: 'ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಸಿದ್ಧಪಡಿಸಲು ಆಗಲಿಲ್ಲ; ಅದನ್ನು ಮತ್ತೆ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ.',
    DOCUMENTS_UNAVAILABLE:
      'ಇನ್‌ವಾಯ್ಸ್‌ಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ, ಆದ್ದರಿಂದ ಸ್ಟೇಟ್‌ಮೆಂಟ್ ಕೂಡ ಲಭ್ಯವಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    reorder_name: 'ಮರು-ಆರ್ಡರ್‌ಗೆ 1 ರಿಂದ 60 ಅಕ್ಷರಗಳಲ್ಲಿ ಹೆಸರು ನೀಡಿ.',
    reorder_schedule:
      'ಪ್ರತಿ 1 ರಿಂದ 12 ವಾರಗಳಿಗೊಮ್ಮೆ ಆಯ್ಕೆ ಮಾಡಿ, ಅಥವಾ ತಿಂಗಳ 1 ರಿಂದ 28 ರೊಳಗಿನ ಒಂದು ದಿನವನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    reorder_lines: 'ಆ ಆರ್ಡರ್‌ನಲ್ಲಿ ಮರು-ಆರ್ಡರ್ ಮಾಡಬಹುದಾದ ಏನೂ ಇಲ್ಲ.',
    REORDER_INVALID:
      'ಒಂದು ಮರು-ಆರ್ಡರ್‌ನಲ್ಲಿ 1 ರಿಂದ 50 ಬೇರೆ ಬೇರೆ ವಸ್ತುಗಳು ಇರುತ್ತವೆ; ಅದು ಯಾವುದರಿಂದ ಮಾಡಲಾಗಿದೆ ಎಂದು ಪರಿಶೀಲಿಸಿ.',
    reorder_too_many:
      'ಆ ಆರ್ಡರ್‌ನಲ್ಲಿ 50 ಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇರೆ ಬೇರೆ ವಸ್ತುಗಳಿವೆ, ಇದು ಒಂದು ಮರು-ಆರ್ಡರ್‌ನ ಮಿತಿಗಿಂತ ಹೆಚ್ಚು; ನಿಮಗೆ ಬೇಕಾದವನ್ನು ಕಾರ್ಟ್‌ಗೆ ಹಾಕಿ ಅದರಿಂದ ಮರು-ಆರ್ಡರ್ ಮಾಡಿ.',
    REORDER_LIMIT:
      'ನಿಮ್ಮ ಬಳಿ ಈಗಾಗಲೇ 20 ಮರು-ಆರ್ಡರ್‌ಗಳಿವೆ; ಮೊದಲು ನಿಮಗೆ ಇನ್ನು ಬೇಡವಾದ ಒಂದನ್ನು ಕೊನೆಗೊಳಿಸಿ.',
    REORDER_ENDED: 'ಈ ಮರು-ಆರ್ಡರ್ ಮುಗಿದಿದೆ; ಹೊಸದನ್ನು ಮಾಡಿ.',
    style_move:
      'ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳನ್ನು ಈಗ ವರ್ಗಾಯಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    TOO_LATE_TO_CHANGE:
      'ಆರಂಭದ ಸಮಯ ತುಂಬಾ ಹತ್ತಿರವಿರುವುದರಿಂದ ಈ ಬುಕಿಂಗ್ ಅನ್ನು ಇಲ್ಲಿ ಬದಲಾಯಿಸಲು ಆಗುವುದಿಲ್ಲ; ನಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    booking_time: 'ಖಾಲಿ ಸಮಯಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.',
    CONSULT_LIMIT:
      'ನೀವು ಈಗಾಗಲೇ ಮೂರು ಸಮಾಲೋಚನೆಗಳನ್ನು ಬುಕ್ ಮಾಡಿದ್ದೀರಿ; ಒಂದನ್ನು ರದ್ದುಗೊಳಿಸಿ ಅಥವಾ ಒಂದು ಮುಗಿಯುವವರೆಗೆ ಕಾಯಿರಿ.',
    booking_reason: 'ನೀವು ಏಕೆ ರದ್ದುಮಾಡುತ್ತಿದ್ದೀರಿ ಎಂದು ಕೆಲವು ಪದಗಳಲ್ಲಿ ತಿಳಿಸಿ.',
    style_dropped:
      'ಕೆಲವು ಫೋಟೋಗಳು ಬದಲಾಗಿರುವುದರಿಂದ, ಈ ಸಾಧನದಲ್ಲಿನ ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳನ್ನು ನಿಮ್ಮ ಖಾತೆಗೆ ಸೇರಿಸಲು ಆಗಲಿಲ್ಲ. ಈ ಸಾಧನದಲ್ಲಿ ಅಂಗಡಿಯನ್ನು ಅವು ಈಗಲೂ ಜೋಡಿಸುತ್ತವೆ; ನಿಮ್ಮ ಶೈಲಿಯನ್ನು ನವೀಕರಿಸಲು ಕ್ವಿಜ್ ಅನ್ನು ಮತ್ತೆ ಮಾಡಿ.',
    request_document_type:
      'ದಾಖಲೆಗಳನ್ನು PDF ಆಗಿ ಲಗತ್ತಿಸಿ, ಪ್ರತಿಯೊಂದೂ 10 MB ಗಿಂತ ಕಡಿಮೆ; ಚಿತ್ರಗಳನ್ನು ಫೋಟೋಗಳಾಗಿ ಸೇರಿಸಿ.',
    request_documents: 'ಗರಿಷ್ಠ 10 ಫೈಲ್‌ಗಳನ್ನು ಲಗತ್ತಿಸಿ.',
    ATTACHMENT_NOT_YOURS: 'ನೀವೇ ಅಪ್‌ಲೋಡ್ ಮಾಡಿದ ದಾಖಲೆಗಳು ಅಥವಾ ಫೋಟೋಗಳನ್ನು ಲಗತ್ತಿಸಿ.',
    TOO_MANY_ATTACHMENTS:
      'ಒಂದು ವಿನಂತಿಗೆ ಇಷ್ಟು ಫೈಲ್‌ಗಳನ್ನು ಸೇರಿಸಲಾಗದು; ಕೆಲವನ್ನು ತೆಗೆದು ಮತ್ತೆ ಕಳುಹಿಸಿ.',
    CART_LINEAGE_INVALID:
      'ಓದುವಾಗ ನಿಮ್ಮ ಕಾರ್ಟ್ ಬದಲಾಯಿತು. ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ, ನಂತರ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    MILESTONES_STARTED: 'ಒಂದು ಮೈಲ್‌ಸ್ಟೋನ್ ಆರಂಭವಾಗಿದೆ, ಆದ್ದರಿಂದ ಆಧಾರ ಈಗ ಬದಲಾಗದು.',
    CONTRACT_CHANGED: 'ಒಪ್ಪಂದ ಬದಲಾಗಿದೆ; ಗುತ್ತಿಗೆದಾರರಿಂದ ಹೊಸ ಪ್ರಸ್ತಾಪ ಕೇಳಿ.',
    ITEM_CONTRACT_NOT_ACTIVE: 'ಈ ಐಟಂ-ದರದ ಒಪ್ಪಂದ ಸಕ್ರಿಯವಾಗಿಲ್ಲ.',
  },
});
