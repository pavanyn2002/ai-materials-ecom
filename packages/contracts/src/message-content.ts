// Content of a `message` template (PRD §10): shared by the Templates module, which validates it,
// and Communications, which renders it.
import { z } from 'zod';

export const MESSAGE_CATEGORIES = ['security', 'transactional', 'lifecycle', 'marketing'] as const;
export type MessageCategory = (typeof MESSAGE_CATEGORIES)[number];

const Body = z.string().min(1).max(10_000);
const ProviderChannel = z
  .object({
    body: Body,
    /** Pre-approved template id at the provider (WhatsApp templates, SMS DLT). */
    providerTemplateRef: z.string().max(200).optional(),
  })
  .strict();

export const MessageContent = z
  .object({
    category: z.enum(MESSAGE_CATEGORIES),
    channels: z
      .object({
        email: z
          .object({ subject: z.string().min(1).max(200), body: z.string().min(1).max(50_000) })
          .strict()
          .optional(),
        sms: ProviderChannel.optional(),
        whatsapp: ProviderChannel.optional(),
        push: z
          .object({ title: z.string().min(1).max(100), body: z.string().min(1).max(500) })
          .strict()
          .optional(),
      })
      .strict()
      .refine(
        (channels) => Object.keys(channels).length > 0,
        'a message needs at least one channel',
      ),
  })
  .strict();
export type MessageContent = z.infer<typeof MessageContent>;
