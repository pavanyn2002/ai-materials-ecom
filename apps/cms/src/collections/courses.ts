// {Brand} Certified courses (docs/design/certification.md §1, R3-09): lessons and a test written
// by editors, drafts and versions like the pages. Nothing here is public: staff read courses in
// the CMS and vendors read them in Pro through Growth, which gets each published version. The
// option marked right is the answer key (B1): readable by editors only, and never served by Growth.
import type { CollectionConfig } from 'payload';
import { editors, editorsOnlyField, publishers, requirePublisher } from '../access';
import { slugField, titleField } from '../fields';
import {
  publishCourse,
  rememberLive,
  withdrawOnDelete,
  withdrawOnUnpublish,
  type CourseSync,
} from '../hooks/courses';

/** Growth's course code: the slug, 3 to 61 lowercase letters, digits and single hyphens. */
export const COURSE_SLUG = /^[a-z0-9](-?[a-z0-9]){2,60}$/;
/** A trade's code as Network keeps it (tiling, painting, …). */
export const TRADE_CODE = /^[a-z][a-z0-9_]{1,39}$/;

export const courseSlug = (value: unknown): true | string =>
  typeof value === 'string' && COURSE_SLUG.test(value)
    ? true
    : 'Use lowercase words joined by single hyphens (3 to 61 characters).';

export const tradeCode = (value: unknown): true | string =>
  value === null ||
  value === undefined ||
  value === '' ||
  (typeof value === 'string' && TRADE_CODE.test(value))
    ? true
    : 'Use a trade code, e.g. tiling, or leave it empty for every trade.';

export function coursesCollection(sync: CourseSync): CollectionConfig {
  return {
    slug: 'courses',
    admin: {
      useAsTitle: 'title',
      group: 'Training',
      description:
        'Publishing sends the lessons and test to Pro; unpublishing stops new attempts. Badges already earned stand.',
    },
    versions: { drafts: true, maxPerDoc: 50 },
    access: {
      read: editors,
      readVersions: editors,
      create: editors,
      update: editors,
      delete: publishers,
    },
    hooks: {
      beforeChange: [requirePublisher, rememberLive, publishCourse(sync)],
      afterChange: [withdrawOnUnpublish(sync)],
      beforeDelete: [withdrawOnDelete(sync)],
    },
    fields: [
      titleField,
      slugField(courseSlug),
      { name: 'summary', type: 'textarea', maxLength: 500 },
      {
        name: 'trade',
        type: 'text',
        admin: {
          description: 'The trade the badge counts for in matching; empty: every trade.',
        },
        validate: tradeCode,
      },
      {
        name: 'lessons',
        type: 'array',
        minRows: 1,
        maxRows: 30,
        fields: [
          { name: 'title', type: 'text', required: true, maxLength: 120 },
          {
            name: 'body',
            type: 'textarea',
            required: true,
            maxLength: 20_000,
            admin: { description: 'Plain text; a blank line starts a new paragraph.' },
          },
        ],
      },
      {
        name: 'questions',
        type: 'array',
        minRows: 1,
        maxRows: 100,
        admin: { description: 'The test. Mark exactly one option right in each question.' },
        fields: [
          { name: 'prompt', type: 'textarea', required: true, maxLength: 500 },
          {
            name: 'options',
            type: 'array',
            minRows: 2,
            maxRows: 6,
            fields: [
              { name: 'text', type: 'text', required: true, maxLength: 200 },
              {
                name: 'correct',
                type: 'checkbox',
                defaultValue: false,
                // The key (B1): editors only, even if the collection's reading ever widens.
                access: { read: editorsOnlyField },
              },
            ],
          },
        ],
      },
    ],
  };
}
