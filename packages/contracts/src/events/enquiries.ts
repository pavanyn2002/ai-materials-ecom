// Enquiries (core-api enquiries module, docs/design/adaptability.md §5.2, D-ADAPT-8; R3-22): the
// bounded enquiry → visit → booking flow for lines that sell neither a project nor a quick job
// (property sales, rentals, venues and events). Ids, codes and states only: never the customer's
// message, phone or name, and never an amount (money travels on Payments' own events).
import { z } from 'zod';
import { defineEvent } from './define-event';

/** The fixed machine's states (adaptability.md §5.2). */
export const ENQUIRY_STATES = [
  'new',
  'contacted',
  'visit_scheduled',
  'visited',
  'booking_requested',
  'booked',
  'closed',
  'lost',
  'cancelled',
] as const;

/**
 * An enquiry was made (`from` null) or moved along its fixed machine. Comms tells the partner and
 * the customer; automations act on it (§6.3).
 */
export const EnquiryMovedV1 = defineEvent(
  'enquiries.enquiry.moved.v1',
  z.object({
    enquiryId: z.string().startsWith('enq_'),
    /** The `enquiry_line` item's key, the line's code. */
    lineCode: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    offeringId: z.string().startsWith('eof_'),
    partnerOrgId: z.string().startsWith('org_'),
    customerId: z.string().startsWith('usr_'),
    /** The CRM lead the enquiry is linked to. */
    leadId: z.string().startsWith('led_').nullable(),
    from: z.enum(ENQUIRY_STATES).nullable(),
    to: z.enum(ENQUIRY_STATES),
    /** Who moved it, by kind only. */
    by: z.enum(['customer', 'partner', 'staff', 'system']),
  }),
);
