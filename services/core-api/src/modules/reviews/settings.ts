// Reviews' settings (docs/design/configuration.md §10 S3; R2-74): how many photos a review takes,
// public as web's review form states it. The default is the constant it replaced (C10); the
// database's ceiling of 20 is the hard bound (adaptability.md §7). The reject reasons stay code:
// they are stored on reviews and are the published moderation criteria (R6).
import { boolean, defineSetting, int } from '../settings';
import { MAX_PHOTOS, REVIEW_PHOTOS_CEILING } from './rules';

export const REVIEW_PHOTOS = defineSetting({
  key: 'reviews.limits.max_photos',
  type: int({ min: 0, max: REVIEW_PHOTOS_CEILING }),
  unit: 'count',
  default: MAX_PHOTOS,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  group: 'Storefront › Reviews',
  label: 'Photos per review',
  help: 'The most of their own site photos a customer may add to a review; 0 takes none.',
});

/**
 * reviews.md Q2 (TF-10): whether a vendor may reply, once and moderated, to its
 * published reviews, and whether published replies show. Off as shipped; a policy choice, so a
 * second person confirms a change. Off again hides every reply and takes no new one: nothing is
 * deleted, so turning it back on shows them as they were.
 */
export const REVIEW_REPLIES = defineSetting({
  key: 'reviews.replies.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Storefront › Reviews',
  label: 'Vendors reply to reviews',
  help: 'On: a business may reply once to each of its published reviews; Ops moderate the reply on the published criteria before it shows under the review. Off: no new replies, and published ones are hidden. Lawyer to confirm (consumer-review rules, IS 19000).',
});

export const reviewSettings = [REVIEW_PHOTOS, REVIEW_REPLIES] as const;
