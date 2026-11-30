// Handoff messages (docs/design/handoff-notifications.md, FG-10): whoever a rental booking, a
// design engagement, a wage run, a purchase approval, an invoice finding, a store pickup, a
// disputed handover, a snag, a project Ops started or a returned payment now waits for is told.
// English here; Hindi and Kannada drafts in seeds-handoffs-languages.ts. Each says what happened
// and where to act, never a person's words, a site's address or an amount beyond the one the
// recipient is owed or asked about.
import { brand as brandConfig } from '@brand/config';
import type { MessageSeed } from './seeds';

const BRAND = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } };
const MONEY = {
  type: 'object',
  required: ['amountPaise', 'currency'],
  properties: { amountPaise: { type: 'string', pattern: '^-?\\d+$' }, currency: { const: 'INR' } },
};
const LINK = { type: 'string', format: 'uri' };
const schema = (properties: Record<string, unknown>) => ({
  type: 'object',
  required: ['brand', ...Object.keys(properties)],
  properties: { brand: BRAND, ...properties },
});
const brand = { name: brandConfig.names.product };
const { web: WEB, pro: PRO, seller: SELLER } = brandConfig.domains.production;
const amount = { amountPaise: '1500000', currency: 'INR' };

/**
 * Messages that only say something ended well: `lifecycle`, so quiet hours hold them and a person
 * may switch them off (notification-preferences.md N2, N4). Everything that waits on its recipient
 * is `transactional`.
 */
export const LIFECYCLE_HANDOFFS: ReadonlySet<string> = new Set([
  'design.engagement_completed',
  'design.version_approved',
  'project.snag_closed',
  'marketplace.payout_hold_cleared',
]);

/** A handoff's message: push and email, linked to the screen where the recipient acts. */
export const handoff = (
  key: string,
  name: string,
  text: string,
  linkText: string,
  link: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
): MessageSeed => ({
  key,
  name,
  content: {
    category: LIFECYCLE_HANDOFFS.has(key) ? 'lifecycle' : 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">${linkText}</a></p>`,
      },
    },
  },
  variablesSchema: schema({ link: LINK, ...extra }),
  example: { brand, link, ...example },
});

const RENTER = `${WEB}/account/rentals/rqb_01M4T000000000000000000001`;
const OWNER = `${SELLER}/rentals/bookings/rqb_01M4T000000000000000000001`;
const CUSTOMER_DESIGN = `${WEB}/account/design/dgn_01M4T000000000000000000001`;
const DESIGNER = `${PRO}/design/dgn_01M4T000000000000000000001`;
const APPROVAL = `${WEB}/account/purchases/approvals/pap_01M4T000000000000000000001?for=org_01M4T000000000000000000001`;
const SELLER_ORDER = `${SELLER}/seller-orders/mto_01M4T000000000000000000001`;
const PROJECT = `${WEB}/account/projects/prj_01M4T000000000000000000001`;
const SNAGS = `${PRO}/projects/prj_01M4T000000000000000000001/snags`;
const MONEY_VAR = { amount: MONEY };
const MONEY_EXAMPLE = { amount };

/** Equipment rental (equipment-rental.md §5, H1): the owner and the renter, each their part. */
const RENTAL_MESSAGES: MessageSeed[] = [
  handoff(
    'rental.booking_requested',
    'A booking request for your machine',
    'Someone has asked to hire your machine. Confirm or decline the request.',
    'Open the booking',
    OWNER,
  ),
  handoff(
    'rental.deposit_due',
    'Pay the deposit to confirm your hire',
    'The owner has accepted your hire. Pay the deposit to confirm it before the time runs out.',
    'Pay the deposit',
    RENTER,
  ),
  handoff(
    'rental.booking_confirmed',
    'Your hire is confirmed',
    'Your machine hire is confirmed. The owner will hand it over as agreed.',
    'Open the booking',
    RENTER,
  ),
  handoff(
    'rental.booking_declined',
    'Your hire request was declined',
    'The owner could not take your hire request. Nothing was charged; you can ask for another machine.',
    'Open the booking',
    RENTER,
  ),
  handoff(
    'rental.booking_cancelled',
    'Your hire was cancelled',
    'The owner has cancelled your machine hire. Any deposit you paid goes back to where it came from.',
    'Open the booking',
    RENTER,
  ),
  handoff(
    'rental.booking_cancelled_owner',
    'A hire was cancelled',
    'The renter has cancelled a hire of your machine. Its dates are free again.',
    'Open the booking',
    OWNER,
  ),
  handoff(
    'rental.booking_expired',
    'Your hire request has lapsed',
    'The deposit for your machine hire was not paid in time, so the request has lapsed. You can ask again.',
    'Open the booking',
    RENTER,
  ),
  handoff(
    'rental.claim_raised',
    'A claim on your deposit',
    'The owner has recorded the machine’s return and claims {{money amount}} from your deposit. Accept the claim or dispute it before the time to respond runs out.',
    'Review the claim',
    RENTER,
    MONEY_VAR,
    MONEY_EXAMPLE,
  ),
  handoff(
    'rental.claim_disputed',
    'Your claim is disputed',
    'The renter disputes your claim on the deposit. Our team will look at both records and decide; the deposit stays held until then.',
    'Open the booking',
    OWNER,
  ),
  handoff(
    'rental.deposit_settled',
    'Your deposit is settled',
    'Your hire is settled: {{money amount}} of your deposit goes back to where it came from.',
    'Open the booking',
    RENTER,
    MONEY_VAR,
    MONEY_EXAMPLE,
  ),
  handoff(
    'rental.dispute_decided',
    'The deposit dispute is decided',
    'Our team has decided the dispute on your claim: {{money amount}} of the deposit is kept for you.',
    'Open the booking',
    OWNER,
    MONEY_VAR,
    MONEY_EXAMPLE,
  ),
];

/** Design and architecture (design-architecture.md §5, H3): the customer and the designer. */
const DESIGN_MESSAGES: MessageSeed[] = [
  handoff(
    'design.engagement_requested',
    'A customer asked for your design work',
    'A customer has asked your business for design work, with their brief. Send a proposal or decline it.',
    'Open the request',
    DESIGNER,
  ),
  handoff(
    'design.proposal_received',
    'A proposal for your design work',
    'Your designer has sent a proposal with its scope and fees. Accept it to start, or cancel the request.',
    'Review the proposal',
    CUSTOMER_DESIGN,
  ),
  handoff(
    'design.proposal_accepted',
    'Your proposal was accepted',
    'The customer has accepted your proposal. The work can start.',
    'Open the engagement',
    DESIGNER,
  ),
  handoff(
    'design.engagement_declined',
    'Your design request was declined',
    'The designer could not take your request. You can ask another designer.',
    'Open the request',
    CUSTOMER_DESIGN,
  ),
  handoff(
    'design.engagement_stopped',
    'Your designer ended the work',
    'Your designer has ended the design work. Anything you paid and they did not earn goes back to you.',
    'Open the engagement',
    CUSTOMER_DESIGN,
  ),
  handoff(
    'design.engagement_cancelled',
    'A customer cancelled design work',
    'The customer has cancelled the design work with your business.',
    'Open the engagement',
    DESIGNER,
  ),
  handoff(
    'design.engagement_completed',
    'Design work completed',
    'The customer has marked the design work completed. Thank you.',
    'Open the engagement',
    DESIGNER,
  ),
  handoff(
    'design.version_submitted',
    'New design files to review',
    'Your designer has sent design files for your review. Approve them or ask for changes.',
    'Review the files',
    CUSTOMER_DESIGN,
  ),
  handoff(
    'design.version_approved',
    'Your design files were approved',
    'The customer has approved the design files you sent.',
    'Open the engagement',
    DESIGNER,
  ),
  handoff(
    'design.version_changes_requested',
    'Changes asked to your design files',
    'The customer has asked for changes to the design files you sent. Their reason is on the engagement.',
    'Open the engagement',
    DESIGNER,
  ),
];

/** Approvals a business waits on (labour-hiring.md, purchasing.md §8; H2, H4). */
const APPROVAL_MESSAGES: MessageSeed[] = [
  handoff(
    'labour.wage_run_waiting',
    'A wage run waits for approval',
    'A wage run from {{date from}} to {{date to}} for {{lines}} workers, {{money amount}} net, waits for your approval.',
    'Review the wage run',
    `${PRO}/labour/wages/lwr_01M4T000000000000000000001`,
    {
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date' },
      lines: { type: 'integer', minimum: 0 },
      amount: MONEY,
    },
    { from: '2026-11-01', to: '2026-11-15', lines: 12, amount },
  ),
  handoff(
    'purchase.approval_requested',
    'A purchase waits for approval',
    'A member of your business asks you to approve a purchase of {{money amount}} before {{datetime expiresAt}}.',
    'Review the purchase',
    APPROVAL,
    { amount: MONEY, expiresAt: { type: 'string', format: 'date-time' } },
    { amount, expiresAt: '2026-11-30T06:30:00.000Z' },
  ),
  handoff(
    'purchase.approval_approved',
    'Your purchase was approved',
    'Your purchase was approved. You can place it now.',
    'Open the purchase',
    APPROVAL,
  ),
  handoff(
    'purchase.approval_rejected',
    'Your purchase was not approved',
    'Your purchase was not approved. The decision and any note are on the request.',
    'Open the purchase',
    APPROVAL,
  ),
];

/** A seller's orders (invoice-matching.md M10, handover.md §7 item 6; H5, H6). */
const SELLER_MESSAGES: MessageSeed[] = [
  handoff(
    'marketplace.payout_held_finding',
    'Your payout waits for an invoice check',
    'Your payout for an order is held: its invoice does not match the purchase order or what was received. Correct or withdraw the document, or our team will decide.',
    'Open the order',
    SELLER_ORDER,
  ),
  handoff(
    'marketplace.payout_hold_cleared',
    'Your payout no longer waits',
    'The invoice check on your order is cleared; its payout follows as usual.',
    'Open the order',
    SELLER_ORDER,
  ),
  handoff(
    'marketplace.pickup_booked',
    'A store pickup is booked',
    '{{#if changed}}A buyer moved their pickup:{{else}}A buyer will collect an order:{{/if}} on {{date slotDate}} between {{slotFrom}} and {{slotTo}}. Have it ready at the counter.',
    'Open the order',
    SELLER_ORDER,
    {
      slotDate: { type: 'string', format: 'date' },
      slotFrom: { type: 'string' },
      slotTo: { type: 'string' },
      changed: { type: 'boolean' },
    },
    { slotDate: '2026-11-28', slotFrom: '10:00', slotTo: '12:00', changed: false },
  ),
  handoff(
    'marketplace.handover_disputed',
    'A buyer disputes a handover',
    'A buyer says a handover of their order was not theirs or not right. Our team will look into it and may contact you.',
    'Open the order',
    SELLER_ORDER,
  ),
];

/** Projects (qc-snags-handover.md Q5, projects.md §12 H5; H7, H9). */
const PROJECT_MESSAGES: MessageSeed[] = [
  handoff(
    'project.snag_raised',
    'A snag to fix',
    'A snag has been raised on your project. Fix it and send proof photos.',
    'Open the snags',
    SNAGS,
  ),
  handoff(
    'project.snag_fixed',
    'A snag is fixed: please check',
    'Your professional says a snag is fixed. Check it and confirm, or say it is not fixed.',
    'Check the snag',
    PROJECT,
  ),
  handoff(
    'project.snag_reopened',
    'A snag is not fixed',
    'A snag you marked fixed was found not fixed. Its reason is on the snag.',
    'Open the snags',
    SNAGS,
  ),
  handoff(
    'project.snag_closed',
    'A snag is closed',
    'A snag on your project is closed.',
    'Open the snags',
    SNAGS,
  ),
  handoff(
    'project.started_for_you',
    'We started your project',
    'As we discussed, our team has started your project. See its next steps; you can cancel it there if you did not want it.',
    'Open the project',
    PROJECT,
  ),
];

/** A payment going back unapplied (material-bank-transfer.md §8, H8): every channel, as refunds. */
const RETURNED_TEXT =
  '{{money amount}} you paid for {{purposeLabel}} could not be applied and is going back to the account or card it came from.{{#if short}} It was less than the amount due: send the whole amount in one payment.{{/if}}';
const PAYMENT_RETURNED: MessageSeed = {
  key: 'payment.returned',
  name: 'Payment being returned',
  content: {
    category: 'transactional',
    channels: {
      sms: { body: RETURNED_TEXT },
      whatsapp: { body: RETURNED_TEXT },
      push: { title: '{{brand.name}}', body: RETURNED_TEXT },
      email: {
        subject: '{{brand.name}}: Payment being returned',
        body: `<p>${RETURNED_TEXT}</p>`,
      },
    },
  },
  variablesSchema: schema({
    amount: MONEY,
    purposeLabel: { type: 'string' },
    short: { type: 'boolean' },
  }),
  example: { brand, amount, purposeLabel: `order mto_01M4T000000000000000000001`, short: true },
};

export const HANDOFF_MESSAGES: MessageSeed[] = [
  ...RENTAL_MESSAGES,
  ...DESIGN_MESSAGES,
  ...APPROVAL_MESSAGES,
  ...SELLER_MESSAGES,
  ...PROJECT_MESSAGES,
  PAYMENT_RETURNED,
];
