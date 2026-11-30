// What each kind of file may be (docs/design/media.md §2.1, I2): the server signs only uploads
// that fit their purpose, from those the purpose names.
import type { Permission } from '@platform/authz';

export interface PurposeRule {
  types: readonly string[];
  maxBytes: number;
  visibility: 'public' | 'private';
  retentionDays: number | null;
  variants: boolean;
  uploadable: boolean;
  /**
   * Who may upload (R1-52): a person for themselves (`self`), a member for their active
   * organisation holding one of `org` (any member when it is empty), or staff holding `staff`.
   */
  uploaders: { self: boolean; org: readonly Permission[] | null; staff: Permission | null };
  /** What staff need besides `media:read` to read one (R1-52). */
  staffRead?: Permission;
  /** What a member needs, in the owning organisation, to read one (R1-52). */
  orgRead?: Permission;
  /**
   * The module that takes the file sets when it is deleted (crew-attendance.md C5): until then
   * it expires as an untaken upload, and taking it never clears that end.
   */
  expirySetByModule?: boolean;
}

export const PURPOSES = {
  catalogue_image: {
    types: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'public',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: null, staff: 'catalogue:manage' },
  },
  /**
   * A product's tileable texture for the room visualiser (room-visualiser.md V3): public, one
   * repeat of the material at its real size, which Catalogue keeps beside it.
   */
  product_texture: {
    types: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'public',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: null, staff: 'catalogue:manage' },
  },
  /**
   * A seller's photos of a product it proposes (operations-gaps.md §3): private to the seller and
   * the catalogue team; a photo Ops choose becomes a new public catalogue image (O5).
   */
  product_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:offers:manage'], staff: 'catalogue:manage' },
    staffRead: 'catalogue:manage',
    orgRead: 'org:offers:manage',
  },
  /**
   * The maker's brochure a seller uploads for an AI suggestion of a product's details
   * (listing-extraction.md §2): read once, private to the seller and the catalogue team, deleted a
   * week after upload whatever happens.
   */
  product_brochure: {
    types: ['application/pdf'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: 7,
    variants: false,
    uploadable: true,
    uploaders: { self: false, org: ['org:offers:manage'], staff: null },
    staffRead: 'catalogue:manage',
    orgRead: 'org:offers:manage',
  },
  /** A customer's own photos, and Ops' field inspection photos and signatures. */
  site_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: true, org: null, staff: 'projects:manage' },
  },
  /**
   * A check-in's photo of the crew on site (crew-attendance.md C5): the vendor's own, never a
   * proof or update photo, never shown to a customer. Deleted UNATTACHED_DAYS after signing unless
   * a check-in takes it; Projects then sets its end (`projects.attendance.photo_retention_days`),
   * which no later lookup clears.
   */
  attendance_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    expirySetByModule: true,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:site'], staff: null },
    staffRead: 'network:manage',
    orgRead: 'org:crew:manage',
  },
  /**
   * A customer's photo of their own room for the visualiser (own-photo-visualiser.md R1, R2): the
   * person's alone (no staff, organisation or service reads it, `canRead`), deleted 30 days after
   * upload (`privacy.retention.room_photos_days`) unless saved to a board, which keeps it while it
   * stays there.
   */
  room_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: 30,
    variants: true,
    uploadable: true,
    uploaders: { self: true, org: null, staff: null },
  },
  /** A vendor's or seller's proof of work, or Ops' proof of delivery for a seller. */
  proof_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: {
      self: false,
      org: ['org:projects:manage', 'org:projects:site', 'org:orders:manage'],
      staff: 'commerce:manage',
    },
  },
  /**
   * A vendor's own work on its public portfolio page (docs/design/pro-app.md V7). Private: the
   * original keeps its EXIF location (I5 strips it from the variants only), so the page shows
   * signed links to the variants and never the original.
   */
  portfolio_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:network:manage'], staff: null },
  },
  /**
   * A vendor's voice note for an AI quote draft (ai-quote-drafts.md §2, Q2): transcribed for the
   * draft and kept a week, private to the organisation's quoting members; never shown to anyone.
   */
  voice_note: {
    types: ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: 7,
    variants: false,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:quote'], staff: null },
    orgRead: 'org:projects:quote',
  },
  /**
   * A buyer's uploaded BOQ file (boq.md B6; TD-02): the workbook, CSV or PDF the rows were read
   * from, kept as their evidence of what was asked for. The person's alone: no staff, organisation
   * or service reads it (`canRead`), and no server opens a workbook or CSV (the browser reads it,
   * Q1); a PDF is sent to the AI provider only when its owner asks for it to be read (B9). Expires
   * as an untaken upload unless a BOQ takes it; Commerce then sets its end
   * (`commerce.boq.source_retention_days`), which no later lookup clears.
   */
  boq_source: {
    types: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/pdf',
    ],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    expirySetByModule: true,
    variants: false,
    uploadable: true,
    uploaders: { self: true, org: null, staff: null },
  },
  /** Kept only while verification needs it (DPDP purpose limitation, compliance note §5.7). */
  kyc_document: {
    types: ['application/pdf', 'image/jpeg', 'image/png'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: 30,
    variants: false,
    uploadable: true,
    uploaders: { self: false, org: ['org:network:manage'], staff: null },
    // Those who verify vendors, and in the vendor, those who manage its Network profile.
    staffRead: 'network:manage',
    orgRead: 'org:network:manage',
  },
  /**
   * A file a vendor sends with a quote version (projects.md §15, TP-11): a drawing, a BOQ, a
   * reference image, a spec sheet or its own quote PDF. Private to the organisation's members;
   * the customer and Ops read one only through Projects, after its version check, and an image
   * through its EXIF-free variant (I5: a reference photo of past work can carry its place). Kept
   * with the project's record. Office files wait for virus scanning (§9 Q1).
   */
  quote_attachment: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 20 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:quote', 'org:projects:manage'], staff: null },
    orgRead: 'org:projects:read',
  },
  /**
   * A drawing, concept board or reference a designer shares in a version (design-architecture.md
   * DA5, TX-01): a PDF or an image, private to the designer's business and to the customer of the
   * engagement it is attached to, who reads it only through Design's short-lived link (an image
   * through its EXIF-free variant, I5). CAD files wait for a safe reader (§10 there). Kept with the
   * version that takes it.
   */
  design_file: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 20 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:design:manage'], staff: null },
    orgRead: 'org:design:read',
  },
  /**
   * A drawing revision's file in a contracted project's register (drawings-rfis.md D4, FG-24): a
   * PDF or an image, uploaded by the business's members who keep the register. Private to the
   * business; the project's customer and Ops read one only through Projects' files, after its own
   * check, an image through its EXIF-free variant (I5). CAD files wait for a safe reader. Kept with
   * the revision that takes it; a revision is never deleted.
   */
  project_drawing: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 20 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:manage'], staff: null },
    orgRead: 'org:projects:read',
  },
  /**
   * A photo on a site safety record (site-safety.md S4, FG-25): an incident, a toolbox talk or a
   * checklist. Private to the business (it can show an injury): never a proof or update photo the
   * customer sees; Ops read the business's records, not the photos. Kept with its record.
   */
  safety_photo: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:site', 'org:projects:manage'], staff: null },
    orgRead: 'org:projects:read',
  },
  /**
   * A supplier's own invoice, credit note or a dealer's quotation (invoice-matching.md M6, M9): a
   * PDF or a photo, uploaded by the supplier's members who manage its orders or by a business's
   * receivers and purchasers. Private to the uploading organisation; the other party to the order
   * reads it only through Commerce, after its own check, a photo through its EXIF-free variant
   * (I5). Kept with the record that takes it; a file is sent to the AI only when its uploader asks
   * for it to be read.
   */
  supplier_invoice: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: {
      self: false,
      org: ['org:orders:manage', 'org:purchases:receive', 'org:purchases:prepare'],
      staff: null,
    },
    staffRead: 'commerce:read',
  },
  /**
   * A seller's test certificate for goods it sends (material-proof.md P1, TP-06): a mill test
   * certificate, a cement test certificate, a lab report or a licence, as a PDF or a photo,
   * uploaded by the seller's members who manage its orders. Private to the seller's organisation;
   * the order's buyer and Ops read it only through Commerce, after its own check, a photo through
   * its EXIF-free variant (I5). Kept with the certificate that takes it.
   */
  material_certificate: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 15 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:orders:manage'], staff: null },
    staffRead: 'commerce:read',
  },
  /**
   * A brand's letter authorising a seller (buyer-extras.md DL8, FG-13): a PDF or a photo,
   * uploaded by the seller's owners who manage its Network profile. Private to the seller's
   * organisation; Ops read it through Network's link to verify it. Kept with the letter.
   */
  brand_letter: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:network:manage'], staff: null },
    staffRead: 'network:read',
    orgRead: 'org:network:read',
  },
  /**
   * A paper for a building permit (permits.md PM5, TX-02): a sale deed, a khata, a drawing, an
   * application or an approval, as a PDF or a photo. Private to the business's members; the
   * project's customer reads one only through Permits, after its own check, and an image through
   * its EXIF-free variant (I5). Kept with the permit that takes it.
   */
  permit_document: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 20 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: true,
    uploadable: true,
    uploaders: { self: false, org: ['org:projects:manage'], staff: null },
    // A sale deed or a khata is the customer's personal data: the business's owners alone.
    orgRead: 'org:projects:manage',
  },
  attachment: {
    types: ['application/pdf', 'image/jpeg', 'image/png'],
    maxBytes: 10 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: false,
    uploadable: true,
    uploaders: { self: true, org: [], staff: null },
  },
  /** Written only by the render job, never uploaded by clients. */
  generated_pdf: {
    types: ['application/pdf'],
    maxBytes: 20 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    variants: false,
    uploadable: false,
    uploaders: { self: false, org: null, staff: null },
    // An organisation's PDFs are its invoices: its money (APP-14).
    orgRead: 'org:money:read',
  },
  /**
   * A person's data export (data-rights.md §2): zipped by the bundle job, never uploaded, read by
   * its owner alone (not staff, I3) and deleted at the expiry the privacy module sets.
   */
  data_export: {
    types: ['application/zip'],
    maxBytes: 50 * 1024 * 1024,
    visibility: 'private',
    retentionDays: null,
    expirySetByModule: true,
    variants: false,
    uploadable: false,
    uploaders: { self: false, org: null, staff: null },
  },
} as const satisfies Record<string, PurposeRule>;

export type Purpose = keyof typeof PURPOSES;
export const UPLOADABLE_PURPOSES = (Object.keys(PURPOSES) as Purpose[]).filter(
  (p) => PURPOSES[p].uploadable,
);

/** The rule for a purpose, with its optional fields. */
export const ruleOf = (purpose: Purpose): PurposeRule => PURPOSES[purpose];

/**
 * Whether a file gets image variants: its purpose makes them, and it is an image. A purpose that
 * takes documents too (`quote_attachment`) makes none for its PDFs, which are ready at once.
 */
export const hasVariants = (purpose: Purpose, contentType: string): boolean =>
  PURPOSES[purpose].variants && contentType.startsWith('image/');

/** What one owner may upload in a day (R1-52): files signed, and their bytes. */
export const UPLOAD_ALLOWANCE = { files: 300, bytes: 2 * 1024 * 1024 * 1024 } as const;

/** An upload no module takes within this many days is deleted (R1-52). */
export const UNATTACHED_DAYS = 14;

export const VARIANTS = { thumb: 320, medium: 1280 } as const;
export type VariantName = keyof typeof VARIANTS;

/** Where each image variant lives; core-api decides, workers only writes there. */
export const variantKeys = (key: string): Record<VariantName, string> => ({
  thumb: `${key}.thumb.webp`,
  medium: `${key}.medium.webp`,
});

/** `<visibility>/<purpose>/<yyyy>/<mm>/<id>`: no user data in keys. */
export function storageKey(purpose: Purpose, id: string, at: Date): string {
  const yyyy = at.getUTCFullYear();
  const mm = String(at.getUTCMonth() + 1).padStart(2, '0');
  return `${PURPOSES[purpose].visibility}/${purpose}/${yyyy}/${mm}/${id}`;
}
