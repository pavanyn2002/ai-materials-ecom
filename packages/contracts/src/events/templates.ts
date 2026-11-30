// Template events (core-api templates module). Published content travels in the event so
// Communications can keep a read model without calling back (communications.md §3).
import { z } from 'zod';
import { defineEvent } from './define-event';

const Owner = {
  ownerKind: z.enum(['platform', 'org', 'user']),
  /** Empty for platform templates. */
  ownerId: z.string(),
};

export const TemplateVersionPublishedV1 = defineEvent(
  'templates.version.published.v1',
  z.object({
    templateId: z.string().startsWith('tpl_'),
    key: z.string(),
    type: z.string(),
    version: z.number().int().positive(),
    ...Owner,
    content: z.record(z.string(), z.unknown()),
    variablesSchema: z.record(z.string(), z.unknown()),
  }),
);

export const TemplateUnpublishedV1 = defineEvent(
  'templates.template.unpublished.v1',
  z.object({ templateId: z.string().startsWith('tpl_'), key: z.string(), ...Owner }),
);
