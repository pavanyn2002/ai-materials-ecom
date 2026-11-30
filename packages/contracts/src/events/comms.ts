// Communications events (docs/design/communications.md §8). No addresses or message content.
import { z } from 'zod';
import { defineEvent } from './define-event';

/** Every attempt on a channel failed; the delivery will not be retried. */
export const DeliveryFailedV1 = defineEvent(
  'comms.delivery.failed.v1',
  z.object({
    notificationId: z.string().startsWith('ntf_'),
    deliveryId: z.string().startsWith('dlv_'),
    templateKey: z.string(),
    channel: z.enum(['email', 'sms', 'whatsapp', 'push']),
    attempts: z.number().int(),
    lastErrorCode: z.string().nullable(),
    /**
     * The event the notification was sent for, so its producer can show the failure beside what
     * it told (supplier-fulfilment.md F9); absent from a sender that does not know it.
     */
    sourceEventId: z.string().startsWith('evt_').nullable().optional(),
  }),
);

/**
 * A customer's SMS or WhatsApp message landed in the inbox (docs/design/messaging.md §5). The CRM
 * (R1-40) reads the thread through Comms; no number or text travels in the event.
 */
export const ConversationMessageReceivedV1 = defineEvent(
  'comms.conversation.message_received.v1',
  z.object({
    conversationId: z.string().startsWith('cnv_'),
    messageId: z.string().startsWith('cmg_'),
    channel: z.enum(['sms', 'whatsapp']),
  }),
);

/** Staff answered a thread in the inbox: the CRM counts it as a response (docs/design/crm.md L4). */
export const ConversationRepliedV1 = defineEvent(
  'comms.conversation.replied.v1',
  z.object({
    conversationId: z.string().startsWith('cnv_'),
    messageId: z.string().startsWith('cmg_'),
    /** The staff member who replied. */
    staffId: z.string().startsWith('usr_'),
  }),
);

/**
 * A message in a project's in-app thread (docs/design/project-home.md §5, H5): Comms tells the
 * participants who did not write it. Ids only; the text stays in the thread.
 */
export const ThreadMessagePostedV1 = defineEvent(
  'comms.thread.message_posted.v1',
  z.object({
    conversationId: z.string().startsWith('cnv_'),
    messageId: z.string().startsWith('cmg_'),
    projectId: z.string().startsWith('prj_'),
    authorKind: z.enum(['customer', 'vendor', 'staff']),
    /** The participants to tell: the customer and the vendor organisation, unless they wrote it. */
    notifyCustomerId: z.string().startsWith('usr_').nullable(),
    notifyVendorOrgId: z.string().startsWith('org_').nullable(),
  }),
);

/**
 * A customer finished the WhatsApp enquiry (docs/design/whatsapp-onboarding.md §5): the CRM opens
 * or joins the number's lead with these facts. No number and no free text.
 */
export const ConversationEnquiryCompletedV1 = defineEvent(
  'comms.conversation.enquiry_completed.v1',
  z.object({
    conversationId: z.string().startsWith('cnv_'),
    flowId: z.string().startsWith('wfl_'),
    /** Null when the customer chose "Something else". */
    serviceCode: z.string().nullable(),
    propertyType: z.enum(['apartment', 'independent_house', 'villa', 'commercial']),
    pincode: z.string().regex(/^[1-9]\d{5}$/),
    budgetBand: z.enum(['under_1l', '1l_3l', '3l_7l', '7l_15l', 'over_15l']),
  }),
);
