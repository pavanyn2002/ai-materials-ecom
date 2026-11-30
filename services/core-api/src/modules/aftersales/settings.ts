// Aftersales' settings (docs/design/warranties.md §9 Q8, plan §2I): the reminder's lead time and
// hour, and how many of their own documents a customer may keep on a warranty. Edited by those who
// run aftersales; read when the sweep runs or a document list is saved.
import { defineSetting, duration, hourOfDay, int } from '../settings';
import { PROOF_PHOTOS_CEILING, REQUEST_PHOTOS_CEILING } from './request-rules';
import { DOCUMENTS_CEILING } from './rules';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'aftersales:manage',
  scopes: ['default'],
  group: 'Aftersales › Warranties',
} as const;

export const REMINDER_DAYS = defineSetting({
  ...common,
  key: 'aftersales.warranties.reminder_days',
  type: duration('days', { min: 1, max: 180 }),
  unit: 'days',
  default: 30,
  public: true,
  label: 'Reminded before the end',
  help: 'Days before a warranty ends that its customer is reminded, once.',
});

export const REMINDER_HOUR = defineSetting({
  ...common,
  key: 'aftersales.warranties.reminder_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: 8,
  public: false,
  label: 'Reminders sent from',
  help: 'The hour (IST) from which the day’s reminders go and ended warranties expire.',
});

export const MAX_DOCUMENTS = defineSetting({
  ...common,
  key: 'aftersales.warranties.max_documents',
  type: int({ min: 1, max: DOCUMENTS_CEILING }),
  unit: 'count',
  default: 5,
  public: true,
  label: 'Documents per warranty',
  help: 'How many of their own files (a warranty card, a bill) a customer may keep on a warranty.',
});

export const RECONCILE_DAYS = defineSetting({
  ...common,
  key: 'aftersales.warranties.reconcile_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  default: 3,
  public: false,
  label: 'Missed warranties looked for over',
  help: 'Days back the daily check registers warranties a delivery or release missed, and voids lines returned in full.',
});

const requests = { ...common, group: 'Aftersales › Service requests' } as const;

/** adaptability.md §7: photos on a claim and on a revisit's proof, within the DB's ceilings. */
export const REQUEST_MAX_PHOTOS = defineSetting({
  ...requests,
  key: 'aftersales.requests.max_photos',
  type: int({ min: 0, max: REQUEST_PHOTOS_CEILING }),
  unit: 'count',
  default: 6,
  public: true,
  label: 'Photos on a claim',
  help: `The most photos a customer adds to a service request; at most ${REQUEST_PHOTOS_CEILING}.`,
});

export const REQUEST_MAX_PROOF_PHOTOS = defineSetting({
  ...requests,
  key: 'aftersales.requests.max_proof_photos',
  type: int({ min: 1, max: PROOF_PHOTOS_CEILING }),
  unit: 'count',
  default: 20,
  public: true,
  label: 'Photos on a revisit’s proof',
  help: `The most photos a vendor adds when completing a revisit; at most ${PROOF_PHOTOS_CEILING}.`,
});

/** warranties.md Q6: hours a vendor has to book the revisit of a claim on its work. */
export const VENDOR_RESPOND_HOURS = defineSetting({
  ...requests,
  key: 'aftersales.requests.vendor_respond_hours',
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: 24,
  public: true,
  label: 'Vendor books the revisit within',
  help: 'Hours from a claim on a vendor’s work to its revisit being booked; stamped on each claim when filed.',
});

export const VENDOR_RESOLVE_DAYS = defineSetting({
  ...requests,
  key: 'aftersales.requests.vendor_resolve_days',
  type: duration('days', { min: 1, max: 60 }),
  unit: 'days',
  default: 7,
  public: true,
  label: 'Vendor fixes it within',
  help: 'Days from a claim on a vendor’s work to the revisit done; stamped on each claim when filed.',
});

/** warranties.md Q6: hours a seller has to accept or decline a claim on its goods. */
export const SELLER_RESPOND_HOURS = defineSetting({
  ...requests,
  key: 'aftersales.requests.seller_respond_hours',
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: 48,
  public: true,
  label: 'Seller answers within',
  help: 'Hours from a claim on a seller’s goods to the seller accepting or declining it.',
});

export const SELLER_RESOLVE_DAYS = defineSetting({
  ...requests,
  key: 'aftersales.requests.seller_resolve_days',
  type: duration('days', { min: 1, max: 60 }),
  unit: 'days',
  default: 14,
  public: true,
  label: 'Seller replaces within',
  help: 'Days from a claim on a seller’s goods to the replacement delivered.',
});

/** warranties.md Q7: a revisit the customer never confirms is resolved after this long. */
export const CONFIRM_DAYS = defineSetting({
  ...requests,
  key: 'aftersales.requests.auto_confirm_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  default: 7,
  public: true,
  label: 'Revisits confirmed after',
  help: 'Days after a vendor’s revisit that it counts as fixed if the customer has not said otherwise.',
});

const amc = {
  ...common,
  edit: 'aftersales:plans:manage',
  group: 'Aftersales › AMC plans',
} as const;

/** amc-plans.md Q7: the first renewal reminder, this many days before a plan's last day. */
export const AMC_RENEWAL_FIRST_DAYS = defineSetting({
  ...amc,
  key: 'aftersales.amc.renewal_first_reminder_days',
  type: duration('days', { min: 2, max: 90 }),
  unit: 'days',
  default: 30,
  public: false,
  label: 'First renewal reminder',
  help: 'Days before an AMC plan ends that its customer is first reminded to renew.',
});

/** amc-plans.md Q7: the second and last renewal reminder. */
export const AMC_RENEWAL_LAST_DAYS = defineSetting({
  ...amc,
  key: 'aftersales.amc.renewal_last_reminder_days',
  type: duration('days', { min: 1, max: 60 }),
  unit: 'days',
  default: 7,
  public: false,
  label: 'Last renewal reminder',
  help: 'Days before an AMC plan ends that its customer is reminded a second and last time.',
});

/** amc-plans.md §4: a plan may be renewed from this many days before its end to as many after. */
export const AMC_RENEWAL_WINDOW_DAYS = defineSetting({
  ...amc,
  key: 'aftersales.amc.renewal_window_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: 30,
  public: false,
  label: 'Renewal window',
  help: 'Days before and after an AMC plan’s last day within which its customer may renew it.',
});

export const aftersalesSettings = [
  REMINDER_DAYS,
  REMINDER_HOUR,
  MAX_DOCUMENTS,
  RECONCILE_DAYS,
  VENDOR_RESPOND_HOURS,
  VENDOR_RESOLVE_DAYS,
  SELLER_RESPOND_HOURS,
  SELLER_RESOLVE_DAYS,
  CONFIRM_DAYS,
  REQUEST_MAX_PHOTOS,
  REQUEST_MAX_PROOF_PHOTOS,
  AMC_RENEWAL_FIRST_DAYS,
  AMC_RENEWAL_LAST_DAYS,
  AMC_RENEWAL_WINDOW_DAYS,
];
