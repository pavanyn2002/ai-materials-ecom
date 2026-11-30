// CRM events (core-api crm module, docs/design/crm.md §6). Ids only.
import { z } from 'zod';
import { defineEvent } from './define-event';

export const LeadCreatedV1 = defineEvent(
  'crm.lead.created.v1',
  z.object({
    leadId: z.string().startsWith('led_'),
    source: z.enum(['web_form', 'whatsapp', 'sms', 'call', 'ad_form', 'referral', 'walk_in']),
  }),
);

/** A lead's first-response deadline passed without a response (L4); published once. */
export const LeadSlaBreachedV1 = defineEvent(
  'crm.lead.sla_breached.v1',
  z.object({
    leadId: z.string().startsWith('led_'),
    assignedTo: z.string().startsWith('usr_').nullable(),
    dueAt: z.iso.datetime(),
  }),
);
