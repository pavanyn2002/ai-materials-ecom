// A seller's photo from the browser to Seller Hub's own upload route (media.md §4, as web's R1-52
// APP-16): one request per photo, its body the photo itself under its own media type, which no
// cross-site form can send. The route passes it on to Media as the seller's organisation, so forms
// carry only media ids and no server action takes more than Next's 1 MB. Three kinds: proof of
// delivery, photos of a product the seller proposes (operations-gaps.md §3), and the maker's
// brochure (a PDF) for an AI suggestion of the product's details (listing-extraction.md §2), and
// the seller's own invoice or credit note, a PDF or a photo (invoice-matching.md M6), and a test
// certificate for goods it sends, a PDF or a photo (material-proof.md P1), and a brand's letter
// authorising the seller, a PDF or a photo (buyer-extras.md DL8). Browser-safe.

/** What a file is for, as the route's `?kind=` names it, and Media's purpose for each. */
export const PHOTO_PURPOSE = {
  proof: 'proof_photo',
  product: 'product_photo',
  brochure: 'product_brochure',
  invoice: 'supplier_invoice',
  // A machine going out on hire or coming back (equipment-rental.md I7, TX-06 screens): the
  // person's own `attachment`, as core-api accepts only the recorder's own uploads as its proof.
  rental: 'attachment',
  certificate: 'material_certificate',
  // A brand's letter authorising the seller (buyer-extras.md DL8, FG-13): a PDF or a photo.
  letter: 'brand_letter',
} as const;
export type PhotoKind = keyof typeof PHOTO_PURPOSE;
export type PhotoPurpose = (typeof PHOTO_PURPOSE)[PhotoKind];

/** The field a picker's form carries while a photo is still uploading. */
export const UPLOADING_FIELD = 'photosUploading';

/** The route a kind of photo goes to: proof photos keep the plain path. */
export const uploadPath = (kind: PhotoKind): string =>
  kind === 'proof' ? '/api/uploads' : `/api/uploads?kind=${kind}`;

/** Media's purpose for the route's `?kind=` (none: a proof photo); null for any other kind. */
export function purposeOf(kind: string | null): PhotoPurpose | null {
  if (kind === null) return PHOTO_PURPOSE.proof;
  return Object.hasOwn(PHOTO_PURPOSE, kind) ? PHOTO_PURPOSE[kind as PhotoKind] : null;
}

/** What Media takes as a proof or product photo (media.md §2.1, operations-gaps.md §2). */
export const PHOTO_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
];
/** Media takes these photos up to 15 MB (media.md §2.1). */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
/** A brochure is a PDF of up to 10 MB (listing-extraction.md §2). */
export const BROCHURE_TYPES: readonly string[] = ['application/pdf'];
export const MAX_BROCHURE_BYTES = 10 * 1024 * 1024;
/** An invoice is a PDF or a photo of up to 10 MB (invoice-matching.md M6). */
export const INVOICE_TYPES: readonly string[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];

/** A rental proof is a person's own `attachment`: Media takes JPEG and PNG photos as one. */
export const ATTACHMENT_PHOTO_TYPES: readonly string[] = ['image/jpeg', 'image/png'];

/** The types Media takes for a purpose. */
export const typesOf = (purpose: PhotoPurpose): readonly string[] =>
  purpose === 'product_brochure'
    ? BROCHURE_TYPES
    : purpose === 'supplier_invoice' ||
        purpose === 'material_certificate' ||
        purpose === 'brand_letter'
      ? INVOICE_TYPES
      : purpose === 'attachment'
        ? ATTACHMENT_PHOTO_TYPES
        : PHOTO_TYPES;
/** The largest file Media takes for a purpose. */
export const maxBytesOf = (purpose: PhotoPurpose): number =>
  purpose === 'product_brochure' ||
  purpose === 'supplier_invoice' ||
  purpose === 'attachment' ||
  purpose === 'brand_letter'
    ? MAX_BROCHURE_BYTES
    : MAX_PHOTO_BYTES;

/** A photo that did not upload, with the code the picker turns into words. */
export class PhotoRefused extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PhotoRefused';
  }
}

/** Why Media would refuse this file of the kind, as an error code; else undefined. */
export function photoProblem(file: Blob, kind: PhotoKind = 'proof'): string | undefined {
  const purpose = PHOTO_PURPOSE[kind];
  if (typesOf(purpose).includes(file.type) && file.size >= 1 && file.size <= maxBytesOf(purpose)) {
    return undefined;
  }
  if (kind === 'rental') return 'rental_type';
  if (kind === 'certificate') return 'certificate_type';
  if (kind === 'letter') return 'letter_type';
  return kind === 'brochure' ? 'brochure_type' : kind === 'invoice' ? 'invoice_type' : 'photo_type';
}

/** Uploads one photo of the kind given; returns its media id once Media has it. */
export async function uploadPhoto(
  file: Blob,
  send: typeof fetch = fetch,
  kind: PhotoKind = 'proof',
): Promise<string> {
  const problem = photoProblem(file, kind);
  if (problem) throw new PhotoRefused(problem);
  const res = await send(uploadPath(kind), {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  }).catch(() => undefined);
  if (!res) throw new PhotoRefused('upload_failed');
  const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown };
  if (res.ok && typeof body.id === 'string') return body.id;
  throw new PhotoRefused(typeof body.error === 'string' ? body.error : 'upload_failed');
}
