// Media's settings (docs/design/configuration.md §10 S3; R2-74): how long a KYC document and a
// customer's room photo (R3-04) are kept. The shipped defaults are the purposes' own retentions (C10).
import { defineSetting, int } from '../settings';
import { PURPOSES } from './purposes';

/**
 * Purpose limitation (DPDP; compliance note §5.7): a KYC document is kept only while verification
 * needs it. Read when the file is uploaded and kept on it as its expiry (C3), so a change applies to
 * documents uploaded after it; the sweep deletes by that expiry. Never below a week, so a
 * verification under way keeps its documents; at most half a year.
 */
export const KYC_RETENTION = defineSetting({
  key: 'privacy.retention.kyc_documents_days',
  type: int({ min: 7, max: 180 }),
  unit: 'days',
  default: PURPOSES.kyc_document.retentionDays,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Privacy › Retention',
  label: 'KYC documents kept',
  help: 'Days a vendor’s uploaded KYC documents are kept, counted from the upload; documents uploaded before a change keep their date.',
});

/**
 * Purpose limitation (own-photo-visualiser.md R2): a room photo the customer did not save to a board
 * is deleted this many days after upload. Read when the photo is uploaded and kept as its expiry,
 * as for KYC documents, so a change applies to photos uploaded after it. A day at least, so the
 * customer can finish marking it; at most a quarter.
 */
export const ROOM_PHOTO_RETENTION = defineSetting({
  key: 'privacy.retention.room_photos_days',
  type: int({ min: 1, max: 90 }),
  unit: 'days',
  default: PURPOSES.room_photo.retentionDays,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Privacy › Retention',
  label: 'Room photos kept unless saved',
  help: 'Days a customer’s own room photo for the visualiser is kept, counted from the upload, unless they save it to a board; photos uploaded before a change keep their date.',
});

export const mediaSettings = [KYC_RETENTION, ROOM_PHOTO_RETENTION] as const;
