// Fields several collections share (docs/design/content.md §2).
import { CONTENT_SLUG } from '@platform/contracts/content';
import type { Field, TextField } from 'payload';

/** Units a cost guide quotes in; Catalogue's work-item units (catalogue.md §2). */
export const UNITS = [
  'sqft', 'sqm', 'rft', 'rmt', 'nos', 'point', 'set', 'lot', 'kg', 'litre', 'bag', 'day', 'visit', 'hour',
] as const; // prettier-ignore

export const slugField = (
  validate: (value: unknown) => true | string = (value) =>
    typeof value === 'string' && value.length <= 120 && CONTENT_SLUG.test(value)
      ? true
      : 'Use lowercase words joined by hyphens.',
): TextField => ({
  name: 'slug',
  type: 'text',
  required: true,
  unique: true,
  index: true,
  admin: { position: 'sidebar', description: 'Lowercase words joined by hyphens; the page URL.' },
  validate,
});

/** A Catalogue service by its code (catalogue.md §2); `web` reads the live service. */
export const serviceCodeField = (required = true): Field => ({
  name: 'serviceCode',
  type: 'text',
  required,
  admin: { description: 'The Catalogue service code, e.g. tiling.' },
  validate: (value: unknown) =>
    (value === null || value === undefined) && !required
      ? true
      : typeof value === 'string' && /^[a-z][a-z0-9_]{1,39}$/.test(value)
        ? true
        : 'Use a Catalogue service code, e.g. tiling.',
});

export const titleField: Field = { name: 'title', type: 'text', required: true, maxLength: 160 };
