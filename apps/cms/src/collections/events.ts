// Trade events (docs/design/trade-events.md §2, R2-63): a showroom evening, a launch or a
// training session, published like the other pages (drafts and versions, public read of published
// events only, E1) and shown at `/trade` and `/trade/events/<slug>`, which refresh on publish (C4).
import type { CollectionConfig } from 'payload';
import { slugField, titleField } from '../fields';
import { page, type PageDeps } from './pages';

export const EVENT_KINDS = ['event', 'launch', 'training'] as const;
export const EVENT_AUDIENCES = ['trade', 'everyone'] as const;

/** An event's page on the site; `/trade` lists it. */
export const eventPath = (slug: string) => `/trade/events/${slug}`;

const timeOf = (value: unknown) =>
  value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN;

/** An event ends after it starts (checked when it is published). */
export function endsAfterStart(value: unknown, startsAt: unknown): true | string {
  const end = timeOf(value);
  if (Number.isNaN(end)) return 'When does it end?';
  const start = timeOf(startsAt);
  return Number.isNaN(start) || end > start ? true : 'An event ends after it starts.';
}

export function eventsCollection(deps: PageDeps): CollectionConfig {
  return page('events', deps, {
    pathOf: async (doc) => (typeof doc['slug'] === 'string' ? eventPath(doc['slug']) : null),
    fields: [
      titleField,
      slugField(),
      {
        name: 'kind',
        type: 'select',
        required: true,
        defaultValue: 'event',
        options: [...EVENT_KINDS],
      },
      {
        name: 'startsAt',
        type: 'date',
        required: true,
        admin: { date: { pickerAppearance: 'dayAndTime' } },
      },
      {
        name: 'endsAt',
        type: 'date',
        required: true,
        admin: { date: { pickerAppearance: 'dayAndTime' } },
        validate: (value: unknown, { siblingData }: { siblingData: unknown }) =>
          endsAfterStart(value, (siblingData as { startsAt?: unknown }).startsAt),
      },
      {
        name: 'venue',
        type: 'text',
        maxLength: 200,
        admin: { description: 'Empty for an online event.' },
      },
      { name: 'city', type: 'text', maxLength: 80 },
      { name: 'online', type: 'checkbox', defaultValue: false },
      { name: 'summary', type: 'textarea', required: true, maxLength: 300 },
      { name: 'body', type: 'richText' },
      {
        name: 'audience',
        type: 'select',
        required: true,
        defaultValue: 'everyone',
        options: [...EVENT_AUDIENCES],
        // Q2: everyone sees every event; `trade` only labels it.
        admin: { description: 'Trade-only events are labelled; everyone can still see them.' },
      },
      {
        name: 'capacity',
        type: 'number',
        min: 1,
        admin: { description: 'Shown only; seats are not counted.' },
      },
      { name: 'heroImage', type: 'upload', relationTo: 'media' },
    ],
  });
}
