import { z } from 'zod';
import { defineEvent } from './define-event';

/** A custom field's personal-data tag (docs/design/adaptability.md §6.1, D-ADAPT-9). */
export const CUSTOM_FIELD_PERSONAL_DATA = ['none', 'direct', 'sensitive'] as const;

/** A custom field's value as stored and sent: text, a number, yes/no, options, or cleared. */
export const CustomFieldValue = z.union([
  z.string().max(4096),
  z.number(),
  z.boolean(),
  z.array(z.string().max(200)).max(100),
  z.null(),
]);
export type CustomFieldValue = z.infer<typeof CustomFieldValue>;

/**
 * A custom field's value was set or cleared on a record (docs/design/adaptability.md §6.1, CD-2):
 * the only way a value leaves core-api, and only for a field whose definition sets
 * `exposeInEvents` (a two-person decision). Existing events never carry custom values. Never the
 * person who changed it; a cleared value is null. A field tagged as personal data (`direct`,
 * `sensitive`) never sends its value: `value` is null and `redacted` true, so consumers learn
 * that it changed and nothing a person's erasure would have to reach.
 */
export const CustomFieldValueSetV1 = defineEvent(
  'customise.field_value.set.v1',
  z
    .object({
      /** The record type (its table: `projects`, `quick_jobs`, …). */
      recordType: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
      recordId: z.string().min(1).max(64),
      /** The field's definition key, `<recordType>.<field>`, and the revision it was written under. */
      field: z.string().min(3).max(80),
      itemId: z.string().startsWith('cfi_'),
      revision: z.number().int().min(1),
      personalData: z.enum(CUSTOM_FIELD_PERSONAL_DATA),
      /** The value; null when cleared, and always null when `redacted`. */
      value: CustomFieldValue,
      /** True exactly when the field holds personal data: its value is withheld. */
      redacted: z.boolean(),
      /** Who set it, by kind only. */
      by: z.enum(['staff', 'customer', 'vendor', 'system']),
    })
    .superRefine((data, ctx) => {
      if (data.redacted !== (data.personalData !== 'none')) {
        ctx.addIssue({
          code: 'custom',
          path: ['redacted'],
          message: 'redacted exactly when the field holds personal data',
        });
      }
      if (data.redacted && data.value !== null) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'a redacted value is null' });
      }
    }),
);
