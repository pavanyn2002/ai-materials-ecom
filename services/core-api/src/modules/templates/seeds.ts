// Platform message templates (docs/design/communications.md §3), and the seeding of every
// platform template (documents: seeds-documents.ts; Hindi and Kannada messages:
// seeds-languages.ts). Communications adds
// `brand` to every message's variables from brand config. Seeding never overwrites edits: an
// existing key is left alone (seed-upgrades.ts moves one still exactly as an older seed left it).
import { brand as brandConfig } from '@brand/config';
import { DEFAULT_EDITION, partOn, type Clock, type Edition } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { settingsVariable } from '@platform/templating';
import { and, eq } from 'drizzle-orm';
import { templates } from './schema';
import { PLATFORM_DOCUMENT_SEEDS, type TemplateSeed } from './seeds-documents';
import { HANDOFF_MESSAGES } from './seeds-handoffs';
import { languageSeeds } from './seeds-languages';
import { createTemplateService, type Actor } from './service';

const BRAND = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } };
const MONEY = {
  type: 'object',
  required: ['amountPaise', 'currency'],
  properties: { amountPaise: { type: 'string', pattern: '^-?\\d+$' }, currency: { const: 'INR' } },
};
const schema = (properties: Record<string, unknown>) => ({
  type: 'object',
  required: ['brand', ...Object.keys(properties)],
  properties: { brand: BRAND, ...properties },
});

/** Preview data only: at send time Communications fills `brand` from config. */
const brand = { name: brandConfig.names.product };
/** The links in preview data, on the brand's production hosts. */
const { web: WEB, pro: PRO, seller: SELLER, ops: OPS } = brandConfig.domains.production;
const amount = { amountPaise: '4000000', currency: 'INR' };
const code = { type: 'string', pattern: '^\\d{6}$' };

export interface MessageSeed {
  key: string;
  name: string;
  content: Record<string, unknown>;
  variablesSchema: Record<string, unknown>;
  example: Record<string, unknown>;
  /** Seeded as a draft, never published by the seed: a machine translation awaiting review. */
  draft?: boolean;
}

const otp = (key: string, name: string, purpose: string): MessageSeed => ({
  key,
  name,
  content: {
    category: 'security',
    channels: {
      sms: {
        body: `{{code}} is your {{brand.name}} code to ${purpose}. It expires in 5 minutes. Do not share it.`,
      },
      whatsapp: {
        body: `{{code}} is your {{brand.name}} code to ${purpose}. It expires in 5 minutes. Do not share it.`,
      },
      email: {
        subject: `Your {{brand.name}} code to ${purpose}`,
        body: `<p>Your code to ${purpose} is <strong>{{code}}</strong>.</p><p>It expires in 5 minutes. If you did not ask for it, you can ignore this email.</p>`,
      },
    },
  },
  variablesSchema: schema({ code }),
  example: { brand, code: '123456' },
});

const money = (
  key: string,
  name: string,
  category: string,
  text: string,
  extra: Record<string, unknown> = {},
): MessageSeed => ({
  key,
  name,
  content: {
    category,
    channels: {
      sms: { body: text },
      whatsapp: { body: text },
      push: { title: '{{brand.name}}', body: text },
      email: { subject: `{{brand.name}}: ${name}`, body: `<p>${text}</p>` },
    },
  },
  variablesSchema: schema({ amount: MONEY, ...extra }),
  example: {
    brand,
    amount,
    ...Object.fromEntries(Object.keys(extra).map((k) => [k, 'Milestone 2: tiling'])),
  },
});

/**
 * Booking messages (docs/design/scheduling.md §5). Email carries the video link; SMS and WhatsApp
 * carry the booking page's link instead, because provider templates cannot hold logic
 * (docs/design/messaging.md M2).
 */
const booking = (key: string, name: string, text: string, email = text): MessageSeed => {
  const phone = `${text} Details: {{link}}`;
  return {
    key,
    name,
    content: {
      category: 'transactional',
      channels: {
        sms: { body: phone },
        whatsapp: { body: phone },
        push: { title: '{{brand.name}}', body: text },
        email: {
          subject: `{{brand.name}}: ${name}`,
          body: `<p>${email}</p><p><a href="{{link}}">See your booking</a></p>`,
        },
      },
    },
    variablesSchema: schema({
      bookingLabel: { type: 'string' },
      startsAt: { type: 'string', format: 'date-time' },
      joinUrl: { type: ['string', 'null'] },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      bookingLabel: 'video consultation',
      startsAt: '2026-10-15T04:30:00.000Z',
      joinUrl: `${WEB}/consult/bkg_01M4T000000000000000000001`,
      link: `${WEB}/account/bookings/bkg_01M4T000000000000000000001`,
    },
  };
};
const JOIN = '{{#if joinUrl}} Join the video call: {{joinUrl}}{{/if}}';

/** To the presales list when a lead goes unanswered past its deadline (docs/design/crm.md L4). */
const LEAD_SLA_BREACHED: MessageSeed = {
  key: 'crm.lead.sla_breached',
  name: 'Lead not answered in time',
  content: {
    category: 'transactional',
    channels: {
      email: {
        subject: 'A lead was not answered by {{datetime dueAt}}',
        body: '<p>A lead has had no first response since its deadline at {{datetime dueAt}}.</p><p><a href="{{link}}">Open the lead</a> and answer it now.</p>',
      },
    },
  },
  variablesSchema: schema({
    dueAt: { type: 'string', format: 'date-time' },
    link: { type: 'string', format: 'uri' },
  }),
  example: {
    brand,
    dueAt: '2026-10-14T04:45:00.000Z',
    link: `${OPS}/crm/leads/led_01M4T000000000000000000001`,
  },
};

/** Projects' notifications (docs/design/projects.md §5): email, and push where a browser is registered. */
const project = (
  key: string,
  name: string,
  text: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
  linkText = 'Open the project',
): MessageSeed => ({
  key,
  name,
  content: {
    category: 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">${linkText}</a></p>`,
      },
    },
  },
  variablesSchema: schema({ link: { type: 'string', format: 'uri' }, ...extra }),
  example: {
    brand,
    link: `${WEB}/account/projects/prj_01M4T000000000000000000001`,
    ...example,
  },
});

/** Quick jobs' notifications (docs/design/quick-jobs.md §6): email, and push where registered. */
const job = (
  key: string,
  name: string,
  text: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
  linkText = 'Open the job',
): MessageSeed => ({
  key,
  name,
  content: {
    category: 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">${linkText}</a></p>`,
      },
    },
  },
  variablesSchema: schema({ link: { type: 'string', format: 'uri' }, ...extra }),
  example: {
    brand,
    link: `${WEB}/account/jobs/qjb_01M4T000000000000000000001`,
    ...example,
  },
});
const JOB_TIME = { startsAt: { type: 'string', format: 'date-time' } };
const JOB_TIME_EXAMPLE = { startsAt: '2026-10-16T05:30:00.000Z' };

/** The quick jobs' messages, in the order a job meets them. */
const JOB_MESSAGES: MessageSeed[] = [
  job(
    'job.booked',
    'Job booked',
    'Your job on {{datetime startsAt}} is booked and paid. The payment is held safely until the work is done. We are confirming your professional and will tell you who is coming.',
    JOB_TIME,
    JOB_TIME_EXAMPLE,
  ),
  job(
    'job.assigned',
    'New job for you',
    'A new job on {{datetime startsAt}} is waiting for you. Accept or decline it in the app.',
    JOB_TIME,
    JOB_TIME_EXAMPLE,
  ),
  job(
    'job.accepted',
    'Your professional is confirmed',
    'Your professional is confirmed for {{datetime startsAt}}.',
    JOB_TIME,
    JOB_TIME_EXAMPLE,
  ),
  job(
    'job.completed',
    'Your job is ready for approval',
    'Your professional has marked the job done. Check the work and approve it, or raise an issue, before {{datetime autoReleaseAt}}; after that the payment goes to them by itself.',
    { autoReleaseAt: { type: 'string', format: 'date-time' } },
    { autoReleaseAt: '2026-10-19T08:00:00.000Z' },
  ),
  // TP-09: the vendor hears the customer raised an issue; the issue itself never travels.
  job(
    'job.issue_raised',
    'An issue on your job',
    'The customer has raised an issue on a job you completed. Its payment is held until our team looks into it and decides; we will be in touch.',
    {},
    { link: 'https://pro.brand.example/quick-jobs/qjb_01M4T000000000000000000001' },
  ),
  job(
    'job.review',
    'How did your job go?',
    'Your job is done and your professional has been paid. How did it go? A short review helps other customers choose.',
    {},
    {},
    'Leave a review',
  ),
  job(
    'job.cancelled',
    'Job cancelled',
    'Your job on {{datetime startsAt}} has been cancelled. Anything you paid goes back to where it came from.',
    JOB_TIME,
    JOB_TIME_EXAMPLE,
  ),
  // Installations (installation.md §5): a time chosen once the goods arrive, or cancelled first.
  job(
    'job.installation_schedulable',
    'Choose a time for your installation',
    'Your goods have been delivered. Choose a time for the installation and we will confirm a verified professional.',
    {},
    {},
    'Choose a time',
  ),
  job(
    'job.installation_cancelled',
    'Installation cancelled',
    'Your installation has been cancelled. Anything you paid for it goes back to where it came from.',
  ),
  job(
    'job.cancelled_vendor',
    'Job cancelled',
    'The job on {{datetime startsAt}} has been cancelled. Your calendar is free again.',
    JOB_TIME,
    JOB_TIME_EXAMPLE,
  ),
];

const PRO_PROJECT_LINK = 'https://pro.brand.example/projects/prj_01M4T000000000000000000001';
const REVIEW_LINK = 'https://brand.example/account/projects/prj_01M4T000000000000000000001/review';
/** How an issue ended (milestones.md Q1): a full release, a full refund, or else a split. */
const ISSUE_OUTCOME = { fullRelease: { type: 'boolean' }, fullRefund: { type: 'boolean' } };

/** A permit reminder's variables (permits.md PM6) and an example. */
const PERMIT_REMINDER = {
  permitName: { type: 'string' },
  on: { type: 'string', format: 'date' },
  daysLeft: { type: 'integer', minimum: 0 },
  expiry: { type: 'boolean' },
};
const PERMIT_EXAMPLE = {
  permitName: 'Building plan sanction',
  on: '2026-10-27',
  daysLeft: 14,
  expiry: false,
};

/** A schedule's slip (delay-terms.md D7): the dates as `YYYY-MM-DD`, and an agreed date or none. */
const SLIPPED = {
  slipDays: { type: 'integer', minimum: 1 },
  forecastFinish: { type: 'string', format: 'date' },
  baselineFinish: { type: 'string', format: 'date' },
  agreedOn: { type: ['string', 'null'], format: 'date' },
};
/** A serious site incident's variables (site-safety.md S7, FG-25): no words, no crew. */
const SAFETY_INCIDENT = {
  nearMiss: { type: 'boolean' },
  fatal: { type: 'boolean' },
  occurredOn: { type: 'string', format: 'date' },
};
const SLIPPED_EXAMPLE = {
  slipDays: 6,
  forecastFinish: '2026-12-14',
  baselineFinish: '2026-12-05',
  agreedOn: '2026-12-08',
};

/**
 * A project's lifecycle (TP-09; projects.md §5, reviews.md Q3): its completion and the review
 * reminder, a cancellation, and an issue raised and decided. Each side hears what it needs; the
 * cancel's reason, the issue's text, Ops' note and any amount stay out.
 */
const PROJECT_LIFECYCLE_MESSAGES: MessageSeed[] = [
  project(
    'project.completed',
    'Your project is complete',
    'Your project is complete: the handover is done and your contractor has been paid. How did it go? A short review helps other customers choose, and you can tell us how we did too.',
    {},
    { link: REVIEW_LINK },
    'Leave a review',
  ),
  project(
    'project.completed_vendor',
    'Project complete',
    'The project is complete: the handover is done and its last payment has been released to you. Tell us how working with the customer went, and how we did.',
    {},
    { link: PRO_PROJECT_LINK },
  ),
  project(
    'project.review_reminder',
    'How did your project go?',
    'Your project was completed a few days ago. If you have a moment, a short review of the work helps other customers choose.',
    {},
    { link: REVIEW_LINK },
    'Leave a review',
  ),
  // A building permit's reminder (permits.md PM6, TX-02): to the business, and to the customer
  // when they file it themselves; before its due date, or once before an approval lapses.
  project(
    'project.permit_reminder_vendor',
    'A permit needs attention',
    '{{#if expiry}}The approval for {{permitName}} on your project is valid until {{on}}{{#if daysLeft}}, {{daysLeft}} days from now{{/if}}. Plan its renewal in time.{{else}}{{permitName}} on your project is due by {{on}}{{#if daysLeft}}, {{daysLeft}} days from now{{else}}, today{{/if}}. Check its documents and who files it.{{/if}}',
    PERMIT_REMINDER,
    { ...PERMIT_EXAMPLE, link: PRO_PROJECT_LINK },
  ),
  // A contracted project's forecast slipped past the alert's threshold (delay-terms.md D7, FN
  // TP-01): the customer and the business, with the dates; never the plan's tasks.
  project(
    'project.schedule_slipped',
    'Your project is running late',
    'Your contractor’s schedule now forecasts the work to finish on {{forecastFinish}}, {{slipDays}} working days after the {{baselineFinish}} in the plan.{{#if agreedOn}} The completion date you agreed is {{agreedOn}}.{{/if}} Your project page shows where it stands.',
    SLIPPED,
    SLIPPED_EXAMPLE,
  ),
  project(
    'project.schedule_slipped_vendor',
    'A project is running late',
    'The schedule now forecasts this project to finish on {{forecastFinish}}, {{slipDays}} working days after the baseline’s {{baselineFinish}}.{{#if agreedOn}} The completion date agreed with the customer is {{agreedOn}}.{{/if}} The customer has been told; record progress or log a hold-up the customer caused.',
    SLIPPED,
    { ...SLIPPED_EXAMPLE, link: PRO_PROJECT_LINK },
  ),
  project(
    'project.safety_incident_vendor',
    'A safety incident on a site',
    '{{#if nearMiss}}A near miss{{else}}An incident{{/if}} was recorded on one of your sites on {{occurredOn}}{{#if fatal}}, and it was fatal{{/if}}. See what happened and the actions taken on the project’s safety page.',
    SAFETY_INCIDENT,
    { nearMiss: false, fatal: false, occurredOn: '2026-12-05', link: PRO_PROJECT_LINK },
  ),
  project(
    'project.permit_reminder',
    'A permit for your home',
    '{{#if expiry}}The approval for {{permitName}} for your home is valid until {{on}}{{#if daysLeft}}, {{daysLeft}} days from now{{/if}}.{{else}}{{permitName}}, which you file yourself, is due by {{on}}{{#if daysLeft}}, {{daysLeft}} days from now{{else}}, today{{/if}}. Your contractor’s checklist shows the documents it needs.{{/if}}',
    PERMIT_REMINDER,
    PERMIT_EXAMPLE,
  ),
  project(
    'project.cancelled',
    'Project cancelled',
    'Our team has cancelled your project.{{#if refunding}} Money held for work not yet paid out goes back to where it came from; you will hear as each refund starts.{{/if}}',
    { refunding: { type: 'boolean' } },
    { refunding: true },
  ),
  project(
    'project.cancelled_vendor',
    'Project cancelled',
    'A project you were contracted for has been cancelled. Payments already released to you are not affected. Open the project to see where it stands.',
    {},
    { link: PRO_PROJECT_LINK },
  ),
  project(
    'project.issue_raised',
    'An issue on a milestone',
    'The customer has raised an issue on a milestone you marked complete. Its payment is held until our team looks into it and decides; we will be in touch.',
    {},
    { link: PRO_PROJECT_LINK },
  ),
  project(
    'project.issue_resolved',
    'Your issue has been decided',
    '{{#if fullRelease}}Our team has looked into the issue you raised and released the milestone’s payment to your contractor.{{else}}{{#if fullRefund}}Our team has looked into the issue you raised: the milestone’s payment will be refunded to you.{{else}}Our team has looked into the issue you raised: part of the milestone’s payment will be refunded to you and the rest paid to your contractor.{{/if}}{{/if}}',
    ISSUE_OUTCOME,
    { fullRelease: false, fullRefund: false },
  ),
  project(
    'project.issue_resolved_vendor',
    'An issue has been decided',
    '{{#if fullRelease}}The issue the customer raised on a milestone has been decided: its payment is being released to you.{{else}}{{#if fullRefund}}The issue the customer raised on a milestone has been decided: its payment will be refunded to the customer.{{else}}The issue the customer raised on a milestone has been decided: part of its payment will be refunded to the customer and the rest paid to you.{{/if}}{{/if}}',
    ISSUE_OUTCOME,
    { fullRelease: false, fullRefund: false, link: PRO_PROJECT_LINK },
  ),
];

/**
 * The money steps (TP-10; milestones.md §7): both parties hear the contract is signed, and the
 * vendor that a milestone is funded, so its work can start. The customer's receipt for a funded
 * milestone is `hold.held`, which names it; no amount reaches the vendor here.
 */
const PROJECT_MONEY_MESSAGES: MessageSeed[] = [
  project(
    'project.contract_signed',
    'Your contract is signed',
    'You and your contractor have both signed the contract. Pay the next milestone when you are ready: the money is held safely and released to your contractor only when you approve the work.',
  ),
  project(
    'project.contract_signed_vendor',
    'Contract signed',
    'You and the customer have both signed the contract. You will hear as soon as the customer pays a milestone in; start its work once it is funded.',
    {},
    { link: PRO_PROJECT_LINK },
  ),
  project(
    'project.milestone_funded',
    'A milestone is funded',
    'Milestone {{position}}{{#if title}} ({{title}}){{/if}} is funded: the customer’s payment is held safely. You can start the work; mark it complete with photos when it is done.',
    { position: { type: 'integer', minimum: 1 }, title: { type: 'string', maxLength: 200 } },
    { position: 2, title: 'Tiling', link: PRO_PROJECT_LINK },
  ),
];

/**
 * Customer-requested revisions (TP-08; projects.md §14): the vendor hears of a
 * request that reached it and of one withdrawn after, the customer of one Ops declined, and the
 * vendor of a change the customer rejected. The customer's words and notes stay out.
 */
const REVISION_MESSAGES: MessageSeed[] = [
  project(
    'project.revision_requested',
    'A customer asks for a revision',
    '{{#if postContract}}The customer has asked for a change to the work under contract. Read their request and, if you agree, propose a change from the project.{{else}}The customer has asked you for a revised quote. Read their request and send a revised version from the project.{{/if}}',
    { postContract: { type: 'boolean' } },
    { postContract: false, link: PRO_PROJECT_LINK },
  ),
  project(
    'project.revision_declined',
    'About your revision request',
    'Our team has looked at your request for {{#if postContract}}a change to the work{{else}}a revised quote{{/if}} and has not passed it on to the contractor. Open the project to read why.',
    { postContract: { type: 'boolean' } },
    { postContract: false },
  ),
  project(
    'project.revision_withdrawn',
    'A revision request was withdrawn',
    'The customer has withdrawn their request for {{#if postContract}}a change to the work{{else}}a revised quote{{/if}}. Nothing more is needed from you on it.',
    { postContract: { type: 'boolean' } },
    { postContract: false, link: PRO_PROJECT_LINK },
  ),
  project(
    'project.change_rejected',
    'Change not accepted',
    'The customer did not accept the change you proposed; the contract stays as it was. Open the project to read their note, if they left one.',
    {},
    { link: PRO_PROJECT_LINK },
  ),
];

/**
 * A request and its quotes (TP-19; projects.md §5): the customer's own request acknowledged, with
 * what happens next and when presales call (CRM's public first-response setting); a quote replacing
 * one the customer had, as revised; and each vendor whose quote lost, told so without the winner
 * or any price.
 */
const REQUEST_QUOTE_MESSAGES: MessageSeed[] = [
  project(
    'project.requested',
    'We have your request',
    'Thank you for your request. {{#if packagePath}}We are confirming verified professionals for your package, and you will choose the one to do the work.{{else}}We will call you to arrange a site inspection; after it, verified professionals send you quotes to compare side by side.{{/if}} We usually call within {{settings.crm.leads.first_response_minutes}} minutes during business hours.',
    { packagePath: { type: 'boolean' } },
    {
      packagePath: false,
      settings: settingsVariable({ 'crm.leads.first_response_minutes': 15 }),
    },
  ),
  project(
    'project.quote_revised',
    'A revised quote for your project',
    'A contractor has revised their quote for your project. The new version replaces the one you had; compare it side by side with the others.',
    {},
    { link: `${WEB}/account/projects/prj_01M4T000000000000000000001/quotes` },
    'Compare the quotes',
  ),
  project(
    'project.quote_not_selected',
    'Your quote was not chosen',
    'The customer has chosen another quote for this project, so yours was not selected. Thank you for quoting; nothing more is needed from you on it.',
    {},
    // The project answers 404 to a vendor not chosen, so the link opens Pro's home.
    { link: 'https://pro.brand.example/' },
    'Open {{brand.name}} Pro',
  ),
];

/** To Support when a customer raises an issue on a milestone (TP-09; milestones.md M3). */
const ISSUE_RAISED_STAFF: MessageSeed = {
  key: 'project.issue_raised_staff',
  name: 'Milestone issue to decide',
  content: {
    category: 'transactional',
    channels: {
      email: {
        subject: 'A milestone issue to decide',
        body: '<p>A customer has raised an issue on a project milestone. Its payment is held until the issue is decided.</p><p><a href="{{link}}">Open the project</a></p>',
      },
    },
  },
  variablesSchema: schema({ link: { type: 'string', format: 'uri' } }),
  example: { brand, link: 'https://ops.brand.example/projects/prj_01M4T000000000000000000001' },
};

/** To Support when a project's forecast slips past the alert's threshold (delay-terms.md D7). */
const SCHEDULE_SLIPPED_STAFF: MessageSeed = {
  key: 'project.schedule_slipped_staff',
  name: 'Project running late',
  content: {
    category: 'transactional',
    channels: {
      email: {
        subject: 'A project is running late',
        body: '<p>A contracted project’s schedule forecasts its finish {{slipDays}} working days behind its baseline ({{forecastFinish}} against {{baselineFinish}}).{{#if agreedOn}} A delay term is agreed for {{agreedOn}}.{{/if}}</p><p><a href="{{link}}">Open the project</a></p>',
      },
    },
  },
  variablesSchema: schema({ link: { type: 'string', format: 'uri' }, ...SLIPPED }),
  example: {
    brand,
    link: 'https://ops.brand.example/projects/prj_01M4T000000000000000000001',
    ...SLIPPED_EXAMPLE,
  },
};

/** Materials orders' notifications (docs/design/materials-orders.md §6): email and push. */
const order = (
  key: string,
  name: string,
  text: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
): MessageSeed => ({
  ...job(key, name, text, extra, example, 'Open the order'),
  example: {
    brand,
    link: `${WEB}/account/materials-orders/mto_01M4T000000000000000000001`,
    ...example,
  },
});
const WHEN = (name: string) => ({ [name]: { type: 'string', format: 'date-time' } });
const WHEN_EXAMPLE = (name: string) => ({ [name]: '2026-10-22T06:00:00.000Z' });

/** The materials orders' messages, in the order an order meets them. */
const ORDER_MESSAGES: MessageSeed[] = [
  order(
    'materials.order_received',
    'New materials order to confirm',
    'A paid materials order is waiting for you. Confirm it with a delivery date, or decline it.',
  ),
  order(
    'materials.order_confirmed',
    'Your materials order is confirmed',
    'The seller confirmed your materials order for delivery on {{date promisedDate}}.',
    { promisedDate: { type: 'string', format: 'date' } },
    { promisedDate: '2026-10-20' },
  ),
  order(
    'materials.order_dispatched',
    'Your materials are on their way',
    'Your materials order has left the seller and is on its way to your site.',
  ),
  order(
    'materials.order_delivered',
    'Your materials were delivered',
    'Your materials order was delivered. If anything arrived damaged or short, tell us before {{datetime claimBy}}.',
    WHEN('claimBy'),
    WHEN_EXAMPLE('claimBy'),
  ),
  order(
    'materials.claim_raised',
    'A claim on your delivery',
    'The customer reported damage on a delivery. We will be in touch about it.',
  ),
  order(
    'materials.claim_resolved',
    'Your claim was decided',
    'A claim on a materials order was decided. Open the order to see the outcome.',
  ),
  order(
    'materials.claim_refund_due',
    'A claim refund to make',
    'Ops accepted a materials claim: the disputed hold waits for its refund.',
  ),
  order(
    'materials.order_released',
    'Payment released for your order',
    'The payment for your delivered materials order has been released to you after the return window.',
  ),
  order(
    'materials.order_cancelled',
    'Materials order cancelled',
    'A materials order has been cancelled. Any payment is refunded to its source.',
  ),
];

/** Marketplace orders' notifications (docs/design/marketplace-orders.md §5): email and push. */
const market = (
  key: string,
  name: string,
  text: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
  link = `${WEB}/account/orders/chk_01M4T000000000000000000001`,
): MessageSeed => ({
  ...job(key, name, text, extra, example, 'Open the order'),
  example: { brand, link, ...example },
});
const SELLER_LINK = `${SELLER}/seller-orders/mto_01M4T000000000000000000001`;
const DAY = (name: string) => ({ [name]: { type: 'string', format: 'date' } });

/** The marketplace's messages, in the order a checkout and its seller orders meet them. */
const MARKETPLACE_MESSAGES: MessageSeed[] = [
  // RFQs (docs/design/rfqs.md §5).
  market(
    'marketplace.rfq_bid',
    'A seller bid on your request',
    'A seller has bid on your request for a quote. Compare the bids and order the ones you choose.',
    {},
    {},
    `${WEB}/account/rfqs/rfq_01M4T000000000000000000001`,
  ),
  market(
    'marketplace.order_placed',
    'Your order is placed',
    'Your order of {{money amount}} is paid and placed. Each seller accepts its part, and we tell you as it moves.',
    { amount: MONEY },
    { amount },
  ),
  market(
    'marketplace.order_received',
    'New order to accept',
    'A paid order is waiting for you. Accept it by {{datetime acceptBy}}; after that it is cancelled and refunded.',
    WHEN('acceptBy'),
    WHEN_EXAMPLE('acceptBy'),
    SELLER_LINK,
  ),
  market(
    'marketplace.order_accepted',
    'The seller accepted your order',
    'The seller accepted its part of your order. It should reach you by {{date promisedDate}}.',
    DAY('promisedDate'),
    { promisedDate: '2026-10-16' },
  ),
  market(
    'marketplace.order_dispatched',
    'Your goods are on their way',
    'Part of your order has left the seller and is on its way to your site.',
  ),
  market(
    'marketplace.order_delivered',
    'Your goods were delivered',
    'Part of your order was delivered. Report damage or a shortage before {{datetime claimBy}}, or return goods before {{datetime returnBy}}.',
    { ...WHEN('claimBy'), ...WHEN('returnBy') },
    { ...WHEN_EXAMPLE('claimBy'), ...WHEN_EXAMPLE('returnBy') },
  ),
  market(
    'marketplace.order_cancelled',
    'Part of your order was cancelled',
    'Part of your order was cancelled. What you paid for it goes back to your payment method.',
  ),
  market(
    'marketplace.order_cancelled_seller',
    'An order was cancelled',
    'An order you sold was cancelled. Do not send it; if its pickup was booked, it is cancelled too.',
    {},
    {},
    SELLER_LINK,
  ),
  market(
    'marketplace.refund_started',
    'Your refund is on its way',
    '{{money amount}} is on its way back to your payment method. Expect it by {{date expectedBy}}.',
    { amount: MONEY, ...DAY('expectedBy') },
    { amount, expectedBy: '2026-10-22' },
  ),
  market(
    'marketplace.sample_refund_started',
    'Your sample fee is coming back',
    'You ordered the product you sampled, so {{money amount}} is on its way back to your payment method. Expect it by {{date expectedBy}}.',
    { amount: MONEY, ...DAY('expectedBy') },
    { amount, expectedBy: '2026-10-22' },
  ),
  // Trade buying extras (docs/design/trade-extras.md §6): the counter's code and a reorder's day.
  market(
    'marketplace.ready_for_pickup',
    'Your order is ready to collect',
    'Part of your order is ready to collect at the seller’s store. Give the seller this code at the counter: {{code}}. Do not share it with anyone else.',
    { code },
    { code: '123456' },
  ),
  market(
    'marketplace.reorder_due',
    'Your scheduled reorder is due',
    'Your scheduled reorder is due. At today’s prices it comes to {{money amount}}. Check it and put it in your cart: nothing is bought until you pay.',
    { amount: MONEY },
    { amount },
    `${WEB}/account/reorders/rod_01M4T000000000000000000001`,
  ),
  // Need-by schedules (docs/design/need-by.md N4, plan TD-23): to the business's owners.
  job(
    'marketplace.boq_schedule_alert',
    'BOQ rows to order',
    'Rows of your business’s BOQ need ordering: {{overdue}} past their order-by date, {{atRisk}} due within days and {{leadTimeUnknown}} without a known lead time. Order them in time, or move their need-by dates.',
    {
      overdue: { type: 'integer', minimum: 0 },
      atRisk: { type: 'integer', minimum: 0 },
      leadTimeUnknown: { type: 'integer', minimum: 0 },
    },
    {
      link: `${WEB}/account/boqs/boq_01M4T000000000000000000001/schedule?for=org_01M4T000000000000000000001`,
      overdue: 2,
      atRisk: 1,
      leadTimeUnknown: 0,
    },
    'Open the schedule',
  ),
  // GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md G-N1, FG-29): to the owners.
  job(
    'commerce.gstr2b_at_risk',
    'Invoices missing from GSTR-2B',
    '{{count}} purchase invoices or notes in your books for {{period}} are not in the GSTR-2B you imported, so their input tax credit is at risk. Ask those suppliers to report them.',
    { count: { type: 'integer', minimum: 1 }, period: { type: 'string' } },
    {
      link: `${WEB}/account/purchases/gstr2b/2026-10?for=org_01M4T000000000000000000001`,
      count: 3,
      period: '2026-10',
    },
    'Open the reconciliation',
  ),
  // Supplier credit (docs/design/supplier-credit.md D13, TD-17): a reminder to the buying
  // business of what it owes its supplier, paid to the supplier directly.
  job(
    'marketplace.supplier_credit_due',
    'An order on credit falls due',
    'Your order on {{supplier}}’s credit has {{money amount}} to pay by {{date dueOn}}. Pay {{supplier}} directly: {{brand.name}} does not collect or lend this money.',
    { amount: MONEY, supplier: { type: 'string' }, ...DAY('dueOn') },
    {
      link: `${WEB}/account/purchases/credit?for=org_01M4T000000000000000000001`,
      amount,
      supplier: 'Sharma Traders',
      dueOn: '2026-12-01',
    },
    'Open your credit',
  ),
  job(
    'marketplace.supplier_credit_overdue',
    'An order on credit is overdue',
    'Your order on {{supplier}}’s credit has {{money amount}} past its due day, {{date dueOn}}. Pay {{supplier}} directly: {{brand.name}} does not collect or lend this money.',
    { amount: MONEY, supplier: { type: 'string' }, ...DAY('dueOn') },
    {
      link: `${WEB}/account/purchases/credit?for=org_01M4T000000000000000000001`,
      amount,
      supplier: 'Sharma Traders',
      dueOn: '2026-12-01',
    },
    'Open your credit',
  ),
  // MSME payments (docs/design/msme-payments.md MP4, FG-03): the supplier gave a Udyam number, so
  // the order falls due within the MSMED Act's days and paying late costs the buyer its income-tax
  // deduction for the year (s.43B(h)). An engineering reading; a CA confirms the words.
  job(
    'marketplace.supplier_credit_msme_due',
    'Pay your MSME supplier on time',
    '{{supplier}} is a registered MSME. Your order on its credit has {{money amount}} to pay by {{date dueOn}}, the day the law allows. Paid later, your business cannot claim it as an expense in its income tax until the year it is paid, and the supplier may charge interest. Pay {{supplier}} directly: {{brand.name}} does not collect or lend this money.',
    { amount: MONEY, supplier: { type: 'string' }, ...DAY('dueOn') },
    {
      link: `${WEB}/account/purchases/credit/msme?for=org_01M4T000000000000000000001`,
      amount,
      supplier: 'Sharma Traders',
      dueOn: '2026-12-01',
    },
    'See your MSME dues',
  ),
  job(
    'marketplace.supplier_credit_msme_overdue',
    'Your MSME supplier is past its due day',
    '{{supplier}} is a registered MSME. Your order on its credit has {{money amount}} past its due day, {{date dueOn}}. If it is still unpaid when the financial year ends, your business cannot claim it as an expense in that year’s income tax, only in the year it is paid; the supplier may also charge interest. Pay {{supplier}} directly: {{brand.name}} does not collect or lend this money.',
    { amount: MONEY, supplier: { type: 'string' }, ...DAY('dueOn') },
    {
      link: `${WEB}/account/purchases/credit/msme?for=org_01M4T000000000000000000001`,
      amount,
      supplier: 'Sharma Traders',
      dueOn: '2026-12-01',
    },
    'See your MSME dues',
  ),
  // Supplier fulfilment (docs/design/supplier-fulfilment.md F6, F7, plan TD-09): the buyer
  // hears of a delay, a delivery attempt that failed, and an extra charge to approve or decline.
  market(
    'marketplace.order_delayed',
    'Your delivery is delayed',
    'The seller has told us part of your order will arrive later than promised. It now expects to deliver by {{date expectedDate}}. Our team is following it up; you need not do anything.',
    DAY('expectedDate'),
    { expectedDate: '2026-10-20' },
  ),
  market(
    'marketplace.delivery_attempt_failed',
    'A delivery could not be completed',
    'A delivery of part of your order was attempted but could not be completed. Our team will contact you to arrange it again; please keep someone at the site to receive it.',
  ),
  market(
    'marketplace.order_extra_proposed',
    'The seller asks for an extra charge',
    'The seller has asked for an extra charge of {{money amount}} before GST on part of your order. Nothing is owed unless you approve it. Open the order to approve or decline it.',
    { amount: MONEY },
    { amount },
  ),
  market(
    'marketplace.return_requested',
    'Goods are coming back',
    'A customer is returning goods from an order. Check them when they reach you; the customer is refunded or sent a replacement then.',
    {},
    {},
    SELLER_LINK,
  ),
  market(
    'marketplace.claim_raised',
    'A claim on your delivery',
    'The customer reported damage or a shortage on a delivery. Your payment waits until we decide.',
    {},
    {},
    SELLER_LINK,
  ),
  market(
    'marketplace.claim_resolved',
    'The claim was decided',
    'A claim on an order was decided. Open the order to see the outcome.',
  ),
  market(
    'marketplace.claim_refund_due',
    'A claim refund to make',
    'Ops accepted a marketplace claim: the disputed hold waits for its refund.',
  ),
  market(
    'marketplace.order_released',
    'Payment released for your order',
    'The payment for your delivered order has been released to you after the return window.',
    {},
    {},
    SELLER_LINK,
  ),
];

/** A seller's offer at or below its low-stock level (docs/design/offers.md §5): email and push. */
const OFFER_LOW_STOCK: MessageSeed = {
  ...job(
    'commerce.offer_low_stock',
    'Stock is running low',
    'One of your offers is at or below the low-stock level you set. Restock it, or update its stock, so shoppers can keep buying it.',
    {},
    {},
    'Open the offer',
  ),
  example: { brand, link: `${SELLER}/offers/cpi_01M4T000000000000000000001` },
};

/**
 * The daily digest of construction updates (docs/design/project-home.md §5, R1 plan §5.8): by
 * WhatsApp once registered, and by push and email. The phone body has no logic (messaging.md M2).
 */
const DAILY_DIGEST: MessageSeed = (() => {
  const text =
    'Today on your project: {{updateCount}} update(s) from your contractor, about {{progressPct}}% done. See the photos and notes: {{link}}';
  return {
    key: 'project.daily_digest',
    name: 'Today on your project',
    content: {
      category: 'transactional',
      channels: {
        whatsapp: { body: text },
        push: {
          title: '{{brand.name}}',
          body: 'Today on your project: {{updateCount}} update(s), about {{progressPct}}% done.',
        },
        email: {
          subject: '{{brand.name}}: today on your project',
          body: '<p>Your contractor sent {{updateCount}} update(s) today. The work is about {{progressPct}}% done.</p><p><a href="{{link}}">See the photos and notes</a></p>',
        },
      },
    },
    variablesSchema: schema({
      updateCount: { type: 'integer', minimum: 1 },
      progressPct: { type: 'integer', minimum: 0, maximum: 100 },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      updateCount: 2,
      progressPct: 40,
      link: `${WEB}/account/projects/prj_01M4T000000000000000000001`,
    },
  };
})();

/** A vendor's verification status changed (docs/design/pro-app.md §5): Pro's /verification. */
const NETWORK_STATUS_CHANGED: MessageSeed = {
  key: 'network.status_changed',
  name: 'Your verification status changed',
  content: {
    category: 'transactional',
    channels: {
      push: {
        title: '{{brand.name}} Pro',
        body: 'Your verification status is now: {{statusLabel}}.',
      },
      email: {
        subject: '{{brand.name}} Pro: your verification status changed',
        body: '<p>Your verification status is now: {{statusLabel}}.</p><p><a href="{{link}}">See what it means and what to do next</a></p>',
      },
    },
  },
  variablesSchema: schema({
    statusLabel: { type: 'string' },
    link: { type: 'string', format: 'uri' },
  }),
  example: { brand, statusLabel: 'verified', link: `${PRO}/verification` },
};

/**
 * A referral rewarded (growth.md §5): Comms routes `growth.referral.rewarded.v1` here with what the
 * person got (`reward`) and where to see it. Lifecycle, so it waits out quiet hours.
 */
const REFERRAL_REWARDED: MessageSeed = {
  key: 'growth.referral_rewarded',
  name: 'Your referral earned a reward',
  content: {
    category: 'lifecycle',
    channels: {
      sms: { body: 'Your {{brand.name}} referral earned you {{reward}}. See it here: {{link}}' },
      email: {
        subject: '{{brand.name}}: your referral earned you {{reward}}',
        body: '<p>Thank you for spreading the word: your referral earned you {{reward}}.</p><p><a href="{{link}}">See your referrals</a></p>',
      },
    },
  },
  variablesSchema: schema({
    reward: { type: 'string' },
    link: { type: 'string', format: 'uri' },
  }),
  example: { brand, reward: 'a coupon', link: `${WEB}/account/referrals` },
};

/** Support desk messages to the customer (docs/design/support.md §5): email, and push. */
const ticket = (
  key: string,
  name: string,
  text: string,
  extra: Record<string, unknown> = {},
  example: Record<string, unknown> = {},
  linkText = 'Open your request',
): MessageSeed => ({
  key,
  name,
  content: {
    category: 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">${linkText}</a></p>`,
      },
    },
  },
  variablesSchema: schema({
    reference: { type: 'string' },
    link: { type: 'string', format: 'uri' },
    ...extra,
  }),
  example: {
    brand,
    reference: 'tkt_01M4T000000000000000000001',
    link: `${WEB}/account/support/tkt_01M4T000000000000000000001`,
    ...example,
  },
});

const SUPPORT_MESSAGES: MessageSeed[] = [
  // S3: a grievance is acknowledged as it is received, with the redress deadline.
  ticket(
    'support.ticket.opened',
    'We have your request',
    '{{#if grievance}}We have received your grievance (reference {{reference}}). Our grievance officer will resolve it within {{settings.support.deadlines.grievance.resolve_days}} days and keep you updated.{{else}}We have your request (reference {{reference}}) and will reply within a day.{{/if}}',
    { grievance: { type: 'boolean' } },
    {
      grievance: true,
      settings: settingsVariable({ 'support.deadlines.grievance.resolve_days': 15 }),
    },
  ),
  ticket(
    'support.ticket.replied',
    'A reply to your request',
    'We have replied to your request {{reference}}.',
    {},
    {},
    'Read the reply',
  ),
  ticket(
    'support.ticket.resolved',
    'Your request is resolved',
    'Your request {{reference}} is resolved. If it is not, write back within {{settings.support.tickets.reopen_days}} days and we will reopen it. How did we do?',
    {},
    { settings: settingsVariable({ 'support.tickets.reopen_days': 7 }) },
    'See how it was resolved and rate us',
  ),
];

/** To Support when a ticket misses a deadline (docs/design/support.md S4). */
const TICKET_SLA_BREACHED: MessageSeed = {
  key: 'support.ticket.sla_breached',
  name: 'Ticket past its deadline',
  content: {
    category: 'transactional',
    channels: {
      email: {
        subject: 'Ticket {{reference}} missed its {{deadline}} deadline',
        body: '<p>Ticket {{reference}} was due by {{datetime dueAt}} to {{deadline}} and has been escalated.</p><p><a href="{{link}}">Open the ticket</a></p>',
      },
    },
  },
  variablesSchema: schema({
    reference: { type: 'string' },
    deadline: { type: 'string', enum: ['respond', 'resolve'] },
    dueAt: { type: 'string', format: 'date-time' },
    link: { type: 'string', format: 'uri' },
  }),
  example: {
    brand,
    reference: 'tkt_01M4T000000000000000000001',
    deadline: 'resolve',
    dueAt: '2026-11-15T06:00:00.000Z',
    link: `${OPS}/support/tkt_01M4T000000000000000000001`,
  },
};

/** The warranty wallet's messages to the customer (docs/design/warranties.md §6): email, push. */
const warranty = (key: string, name: string, text: string): MessageSeed => ({
  key,
  name,
  content: {
    category: 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">See it in your warranty wallet</a></p>`,
      },
    },
  },
  variablesSchema: schema({
    title: { type: 'string' },
    endsOn: { type: 'string', format: 'date' },
    link: { type: 'string', format: 'uri' },
  }),
  example: {
    brand,
    title: 'Grey floor tile',
    endsOn: '2027-10-22',
    link: `${WEB}/account/warranties/wty_01M4T000000000000000000001`,
  },
});

/** An AMC plan's messages to the customer (docs/design/amc-plans.md §6): email, push. */
const amcMessage = (
  key: string,
  name: string,
  text: string,
  properties: Record<string, unknown>,
  example: Record<string, unknown>,
): MessageSeed => ({
  key,
  name,
  content: {
    category: 'transactional',
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: `{{brand.name}}: ${name}`,
        body: `<p>${text}</p><p><a href="{{link}}">See your plan</a></p>`,
      },
    },
  },
  variablesSchema: schema({
    planName: { type: 'string' },
    ...properties,
    link: { type: 'string', format: 'uri' },
  }),
  example: {
    brand,
    planName: 'AC care, 4 visits a year',
    ...example,
    link: `${WEB}/account/amc/amc_01M4T000000000000000000001`,
  },
});

const AMC_MESSAGES: MessageSeed[] = [
  amcMessage(
    'aftersales.amc.visit_due',
    'Choose a time for your next visit',
    'Visit {{visitNo}} of your {{planName}} is due on {{date dueOn}}. Choose a time that suits you.',
    {
      visitNo: { type: 'integer', minimum: 1, maximum: 12 },
      dueOn: { type: 'string', format: 'date' },
    },
    { visitNo: 2, dueOn: '2027-01-13' },
  ),
  // Q7: 30 and 7 days before the end (settings).
  amcMessage(
    'aftersales.amc.renewal_due',
    'Your plan ends soon',
    'Your {{planName}} ends on {{date endsOn}}. Renew it to keep your visits coming; nothing renews by itself.',
    { endsOn: { type: 'string', format: 'date' } },
    { endsOn: '2027-10-12' },
  ),
  // Q4: the plan's end refunds the visits never given a time.
  amcMessage(
    'aftersales.amc.ended',
    'Your plan has ended',
    'Your {{planName}} has ended. {{money refund}} for {{visitsRefunded}} visits not taken is on its way back to your payment method.',
    { visitsRefunded: { type: 'integer', minimum: 1, maximum: 12 }, refund: MONEY },
    { visitsRefunded: 1, refund: { amountPaise: '88502', currency: 'INR' } },
  ),
  amcMessage(
    'aftersales.amc.cancelled',
    'Your plan is cancelled',
    'Your {{planName}} is cancelled. {{money refund}} for {{visitsRefunded}} unused visits is on its way back to your payment method.',
    { visitsRefunded: { type: 'integer', minimum: 0, maximum: 12 }, refund: MONEY },
    { visitsRefunded: 2, refund: { amountPaise: '177001', currency: 'INR' } },
  ),
];

const WARRANTY_MESSAGES: MessageSeed[] = [
  warranty(
    'aftersales.warranty.registered',
    'A warranty is in your wallet',
    'The warranty on {{title}} is in your wallet, covered until {{date endsOn}}. Add the warranty card or bill to keep it with the terms.',
  ),
  // Q8: once, a setting's days before the end.
  warranty(
    'aftersales.warranty.expiring',
    'A warranty ends soon',
    'The warranty on {{title}} ends on {{date endsOn}}. If something is wrong with it, ask for service before then.',
  ),
];

/** Service requests and claims (docs/design/warranties.md §6, R2-41). */
const REQUEST_MESSAGES: MessageSeed[] = [
  // To the vendor's or seller's owners: a claim on their work or goods, with its first deadline.
  {
    key: 'aftersales.request.opened',
    name: 'A warranty claim to answer',
    content: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'A customer has a warranty claim on {{title}}. Answer by {{datetime respondBy}}.',
        },
        email: {
          subject: '{{brand.name}}: a warranty claim on {{title}}',
          body: '<p>A customer has a warranty claim on {{title}}. Answer it by {{datetime respondBy}}.</p><p><a href="{{link}}">Open the claim</a></p>',
        },
      },
    },
    variablesSchema: schema({
      title: { type: 'string' },
      respondBy: { type: 'string', format: 'date-time' },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      title: 'Floor tiling',
      respondBy: '2027-03-02T06:00:00.000Z',
      link: `${PRO}/revisits/srq_01M4T000000000000000000001`,
    },
  },
  // To the customer: the vendor says the revisit fixed it (Q7).
  {
    key: 'aftersales.request.done',
    name: 'Is it fixed?',
    content: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'The revisit for {{title}} is done. Tell us whether it is fixed.',
        },
        email: {
          subject: '{{brand.name}}: is it fixed?',
          body: '<p>The revisit for {{title}} is done. Confirm the fix, or tell us it is not fixed and we reopen it.</p><p><a href="{{link}}">See the request</a></p>',
        },
      },
    },
    variablesSchema: schema({
      title: { type: 'string' },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      title: 'Floor tiling',
      link: `${WEB}/account/service-requests/srq_01M4T000000000000000000001`,
    },
  },
  // To Support (W4): a claim missed a deadline.
  {
    key: 'aftersales.request.sla_breached',
    name: 'Warranty claim past its deadline',
    content: {
      category: 'transactional',
      channels: {
        email: {
          subject: 'Warranty claim {{reference}} missed its {{deadline}} deadline',
          body: '<p>Warranty claim {{reference}} was due by {{datetime dueAt}} to {{deadline}} and has been escalated.</p><p><a href="{{link}}">Open the claim</a></p>',
        },
      },
    },
    variablesSchema: schema({
      reference: { type: 'string' },
      deadline: { type: 'string', enum: ['respond', 'resolve'] },
      dueAt: { type: 'string', format: 'date-time' },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      reference: 'srq_01M4T000000000000000000001',
      deadline: 'respond',
      dueAt: '2027-03-02T06:00:00.000Z',
      link: `${OPS}/aftersales/srq_01M4T000000000000000000001`,
    },
  },
];

/** The English message seeds: the base key of each message (i18n.md U8). */
const ENGLISH_MESSAGE_SEEDS: MessageSeed[] = [
  ...SUPPORT_MESSAGES,
  // Every handoff told to whoever it waits for (handoff-notifications.md, FG-10).
  ...HANDOFF_MESSAGES,
  TICKET_SLA_BREACHED,
  ...WARRANTY_MESSAGES,
  ...REQUEST_MESSAGES,
  ...AMC_MESSAGES,
  DAILY_DIGEST,
  ...PROJECT_LIFECYCLE_MESSAGES,
  ISSUE_RAISED_STAFF,
  SCHEDULE_SLIPPED_STAFF,
  ...REVISION_MESSAGES,
  ...PROJECT_MONEY_MESSAGES,
  ...REQUEST_QUOTE_MESSAGES,
  ...JOB_MESSAGES,
  ...ORDER_MESSAGES,
  ...MARKETPLACE_MESSAGES,
  OFFER_LOW_STOCK,
  NETWORK_STATUS_CHANGED,
  REFERRAL_REWARDED,
  project(
    'project.message',
    'New message about your project',
    'There is a new message about your project.',
  ),
  LEAD_SLA_BREACHED,
  project(
    'project.invited',
    'New project to quote',
    'You are invited to quote on a {{serviceCode}} project in {{city}}.',
    { serviceCode: { type: 'string' }, city: { type: 'string' } },
    { serviceCode: 'tiling', city: 'Bengaluru' },
  ),
  project(
    'project.quote_received',
    'New quote for your project',
    'A contractor has sent a quote for your project. Compare the quotes side by side.',
  ),
  project(
    'project.quote_returned',
    'Your quote needs a change',
    'Our team looked at your quote and sent it back with a note. Open the project to read it, make the change and send it again.',
  ),
  // Questions on a quote line (docs/design/quote-comparison.md §5): never the message itself.
  project(
    'project.quote_question',
    'A question about your quote',
    'The customer has asked about a line of your quote. Open the project to answer.',
    {},
    { link: `${PRO}/projects/prj_01M4T000000000000000000001/questions` },
  ),
  project(
    'project.quote_answer',
    'The contractor answered your question',
    'A contractor has answered your question about their quote. Open the comparison to read it.',
    {},
    { link: `${WEB}/account/projects/prj_01M4T000000000000000000001/quotes` },
  ),
  project(
    'project.contract_ready',
    'Contract ready',
    'The contract for your project is ready to review.',
  ),
  project(
    'project.inspection_report_ready',
    'Your inspection report is ready',
    'The report of your site inspection is ready: the rooms we measured, what we found and what we recommend.',
  ),
  project(
    'project.milestone_completed',
    'A milestone is ready for your approval',
    'Your contractor has marked a milestone done. Check the work and approve it, or raise an issue, before {{datetime autoReleaseAt}}; after that the payment goes to the contractor by itself.',
    { autoReleaseAt: { type: 'string', format: 'date-time' } },
    { autoReleaseAt: '2026-10-22T10:00:00.000Z' },
  ),
  project(
    'project.change_proposed',
    'A change to your project',
    'Your contractor has proposed a change to the work and its price. Review it and accept or reject it.',
  ),
  booking(
    'booking.confirmed',
    'Booking confirmed',
    'Your {{bookingLabel}} is booked for {{datetime startsAt}}.',
    `Your {{bookingLabel}} is booked for {{datetime startsAt}}.${JOIN}`,
  ),
  booking(
    'booking.assigned',
    'New booking',
    'A {{bookingLabel}} is booked with you for {{datetime startsAt}}. See it in your calendar.',
  ),
  booking(
    'booking.rescheduled',
    'Booking moved',
    'Your {{bookingLabel}} has moved to {{datetime startsAt}}.',
    `Your {{bookingLabel}} has moved to {{datetime startsAt}}.${JOIN}`,
  ),
  booking(
    'booking.cancelled',
    'Booking cancelled',
    'Your {{bookingLabel}} on {{datetime startsAt}} has been cancelled.',
  ),
  booking(
    'booking.reminder',
    'Booking reminder',
    'Reminder: your {{bookingLabel}} is at {{datetime startsAt}}.',
    `Reminder: your {{bookingLabel}} is at {{datetime startsAt}}.${JOIN}`,
  ),
  otp('otp.login', 'Sign-in code', 'sign in'),
  otp('otp.verify_identity', 'Contact verification code', 'confirm this contact'),
  otp('otp.step_up', 'Account change code', 'confirm an account change'),
  {
    key: 'org.invite',
    name: 'Organisation invitation',
    content: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'You are invited to join {{orgName}} on {{brand.name}} as {{role}}. Sign in to accept: {{link}}',
        },
        whatsapp: {
          body: 'You are invited to join {{orgName}} on {{brand.name}} as {{role}}. Sign in to accept: {{link}}',
        },
        email: {
          subject: 'Join {{orgName}} on {{brand.name}}',
          body: '<p>You are invited to join <strong>{{orgName}}</strong> as {{role}}.</p><p><a href="{{link}}">Sign in to accept</a>. The invitation expires in {{settings.identity.invites.ttl_days}} days.</p>',
        },
      },
    },
    variablesSchema: schema({
      orgName: { type: 'string' },
      role: { type: 'string' },
      link: { type: 'string', format: 'uri' },
    }),
    example: {
      brand,
      orgName: 'Sharma Interiors',
      role: 'member',
      link: 'https://app.example.in/invitations',
      // Identity pins the life it gave the invitation (configuration.md S3).
      settings: settingsVariable({ 'identity.invites.ttl_days': 7 }),
    },
  },
  {
    key: 'session.new_device',
    name: 'New sign-in',
    content: {
      category: 'security',
      channels: {
        sms: {
          body: 'New sign-in to your {{brand.name}} account on {{date at}}. Not you? Sign out of other devices in your account settings.',
        },
        email: {
          subject: 'New sign-in to your {{brand.name}} account',
          body: '<p>Your account was signed in to on {{date at}}.</p><p>If this was not you, sign out of other devices from your account settings.</p>',
        },
      },
    },
    variablesSchema: schema({ at: { type: 'string', format: 'date-time' } }),
    example: { brand, at: '2026-10-13T06:00:00.000Z' },
  },
  money(
    'hold.held',
    'Payment held safely',
    'transactional',
    '{{money amount}} is held safely for {{purposeLabel}}. It is released only when you approve the work.',
    { purposeLabel: { type: 'string' } },
  ),
  money(
    'hold.released',
    'Payment released',
    'transactional',
    '{{money amount}} for {{purposeLabel}} has been released to the vendor.',
    { purposeLabel: { type: 'string' } },
  ),
  money(
    'hold.refunded',
    'Refund started',
    'transactional',
    '{{money amount}} for {{purposeLabel}} is being refunded to your original payment method.',
    { purposeLabel: { type: 'string' } },
  ),
  money(
    'payout.settled',
    'Payout sent',
    'transactional',
    '{{money amount}} has been paid to your bank account.',
  ),
  money(
    'payout.failed',
    'Payout failed',
    'transactional',
    'We could not pay {{money amount}} to your bank account. Our finance team is looking into it.',
  ),
  {
    key: 'reconciliation.break_found',
    name: 'Reconciliation break',
    content: {
      category: 'transactional',
      channels: {
        email: {
          subject: 'Reconciliation break on {{date runDate}}',
          body: '<p>The reconciliation run on {{date runDate}} found a <strong>{{kind}}</strong> break of {{money amount}}.</p><p>Open the finance queue in Ops to resolve it.</p>',
        },
      },
    },
    variablesSchema: schema({
      runDate: { type: 'string', format: 'date-time' },
      kind: { type: 'string' },
      amount: MONEY,
    }),
    example: { brand, runDate: '2026-10-13T00:30:00.000Z', kind: 'AMOUNT_MISMATCH', amount },
  },
  {
    // configuration.md §10 S5: the year's rule pack, reminded weekly through March.
    key: 'settings.rules_due',
    name: 'Rule pack due',
    content: {
      category: 'transactional',
      channels: {
        email: {
          subject: 'Statutory settings for {{financialYear}} are due',
          body: '<p>{{count}} statutory settings have no value from {{date startsAt}}: {{keys}}.</p><p>Import the {{financialYear}} rule pack in Ops, under Settings › Rule packs, or set each value from that date.</p>',
        },
      },
    },
    variablesSchema: schema({
      financialYear: { type: 'string' },
      startsAt: { type: 'string', format: 'date-time' },
      keys: { type: 'string' },
      count: { type: 'integer' },
    }),
    example: {
      brand,
      financialYear: '2027-28',
      startsAt: '2027-03-31T18:30:00.000Z',
      keys: 'tax.gst_tcs.rate_bps, tax.tds.ecommerce.rate_bps',
      count: 2,
    },
  },
];

/**
 * Every message seed: the English ones, then `<key>.hi` and `<key>.kn` of each that reaches
 * customers or vendors (i18n.md U8, U9; seeds-languages.ts). Staff-only messages stay English.
 */
export const PLATFORM_MESSAGE_SEEDS: MessageSeed[] = [
  ...ENGLISH_MESSAGE_SEEDS,
  ...languageSeeds(ENGLISH_MESSAGE_SEEDS),
];

type BoqSeedRow = [item: string, size: string | null, quantity: string, unit: string];
const boqSeed = (key: string, name: string, room: string, rows: BoqSeedRow[]): TemplateSeed => ({
  type: 'boq',
  key: `boq.${key}`,
  name,
  content: {
    rooms: [
      {
        room,
        rows: rows.map(([item, size, quantity, unit]) => ({
          item,
          ...(size ? { size } : {}),
          quantity,
          unit,
        })),
      },
    ],
  },
  variablesSchema: { type: 'object' },
  example: {},
});

/** Room-wise BOQ templates a buyer starts a BOQ from (boq.md Q4); read as data, not rendered. */
export const PLATFORM_BOQ_SEEDS: TemplateSeed[] = [
  boqSeed('bathroom', 'Bathroom (about 40 sq ft)', 'Bathroom', [
    ['Anti-skid floor tile', '300x300 mm', '45', 'sqft'],
    ['Glossy wall tile', '300x450 mm', '180', 'sqft'],
    ['Tile adhesive', null, '6', 'bags'],
    ['Wall-hung EWC with seat cover', null, '1', 'nos'],
    ['Wash basin with pedestal', null, '1', 'nos'],
    ['Basin mixer', null, '1', 'nos'],
    ['Overhead shower', null, '1', 'nos'],
    ['Health faucet', null, '1', 'nos'],
  ]),
  boqSeed('kitchen', 'Kitchen (about 80 sq ft)', 'Kitchen', [
    ['Vitrified floor tile', '600x600 mm', '85', 'sqft'],
    ['Dado wall tile', '300x600 mm', '60', 'sqft'],
    ['Tile adhesive', null, '5', 'bags'],
    ['Stainless steel kitchen sink', null, '1', 'nos'],
    ['Sink mixer', null, '1', 'nos'],
    ['Interior emulsion paint', null, '4', 'litres'],
  ]),
  boqSeed('living-room', 'Living room (about 200 sq ft)', 'Living room', [
    ['Vitrified floor tile', '800x800 mm', '220', 'sqft'],
    ['Tile adhesive', null, '10', 'bags'],
    ['Interior emulsion paint', null, '20', 'litres'],
    ['Wall putty', null, '2', 'bags'],
  ]),
];

/** Every platform template: messages, the documents of R1-20, and BOQ templates (R2-16). */
export const PLATFORM_SEEDS: TemplateSeed[] = [
  ...PLATFORM_MESSAGE_SEEDS.map((seed) => ({ ...seed, type: 'message' as const })),
  ...PLATFORM_DOCUMENT_SEEDS,
  ...PLATFORM_BOQ_SEEDS,
];

/** The platform templates an edition has: those of a part it leaves out are not seeded. */
export const platformSeeds = (edition: Edition): TemplateSeed[] =>
  PLATFORM_SEEDS.filter((seed) => seed.part === undefined || partOn(edition, seed.part));

/**
 * Creates the edition's missing seeds (the tree's default edition unless given) and publishes
 * them, except drafts: the Hindi and Kannada machine translations wait for the translator, who
 * publishes each in Ops (i18n.md U15). Until then Comms sends English. Returns how many were
 * created.
 */
export async function seedPlatformTemplates(
  db: Db,
  clock: Clock,
  actor: Actor,
  edition: Edition = DEFAULT_EDITION,
): Promise<number> {
  const service = createTemplateService({ db, clock });
  const owner = { kind: 'platform' as const, id: '' };
  let created = 0;
  for (const seed of platformSeeds(edition)) {
    const [existing] = await db
      .select({ id: templates.id })
      .from(templates)
      .where(
        and(
          eq(templates.ownerKind, 'platform'),
          eq(templates.ownerId, ''),
          eq(templates.key, seed.key),
        ),
      );
    if (existing) continue;
    const row = await service.create(
      owner,
      {
        type: seed.type,
        key: seed.key,
        name: seed.name,
        content: seed.content,
        variablesSchema: seed.variablesSchema,
      },
      actor,
    );
    if (!seed.draft) await service.publish(owner, row.id, actor);
    created += 1;
  }
  return created;
}
