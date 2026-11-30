// Documents & Media events (core-api media module, docs/design/media.md §5). Ids and storage
// keys only: keys hold no user data (`<visibility>/<purpose>/<yyyy>/<mm>/<id>`).
import { z } from 'zod';
import { defineEvent } from './define-event';

/** An upload passed its checks; workers makes image variants for purposes that have them. */
export const MediaObjectUploadedV1 = defineEvent(
  'media.object.uploaded.v1',
  z.object({
    mediaId: z.string().startsWith('med_'),
    purpose: z.string(),
    contentType: z.string(),
    storageKey: z.string(),
    /** Where workers writes each variant (WebP): `<storageKey>.<name>.webp`. */
    variantKeys: z.object({ thumb: z.string(), medium: z.string() }),
  }),
);

/** A module asked for a PDF; workers renders the stored HTML and records the result. */
export const MediaDocumentRequestedV1 = defineEvent(
  'media.document.requested.v1',
  /** The HTML is at `htmlKey`; the PDF goes to `storageKey`. */
  z.object({ mediaId: z.string().startsWith('med_'), storageKey: z.string(), htmlKey: z.string() }),
);

/**
 * A person's data export is staged (data-rights.md §5): workers zips the parts, one JSON file per
 * part named by its key in `partKeys`, writes the zip to `storageKey` and records the result.
 */
export const MediaBundleRequestedV1 = defineEvent(
  'media.bundle.requested.v1',
  z.object({
    mediaId: z.string().startsWith('med_'),
    storageKey: z.string(),
    /** File name in the zip (`identity.json`) to the staged part's key. */
    partKeys: z.record(z.string(), z.string()),
  }),
);

/**
 * A customer's room photo is ready for surface finding (own-photo-visualiser.md §5): workers runs
 * the segmentation provider on the EXIF-free `imageKey` (the photo's medium variant, under
 * `private/room_photo/`) and records what it found for the room. Ids and keys only.
 */
export const MediaSegmentationRequestedV1 = defineEvent(
  'media.segmentation.requested.v1',
  z.object({
    roomId: z.string().startsWith('orm_'),
    mediaId: z.string().startsWith('med_'),
    imageKey: z.string(),
  }),
);
