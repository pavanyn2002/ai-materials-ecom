// Documents & Media module public API (docs/design/media.md).
export { PURPOSES, UPLOAD_ALLOWANCE, variantKeys, type Purpose } from './purposes';
export { registerMediaRoutes } from './routes';
export { MEDIA_STATUSES, mediaObjects, type ImageQuality } from './schema';
export { hasSignature, SIGNED_TYPES } from './signatures';
export { createMediaService, type MediaObject, type MediaService } from './service';
export { mediaPersonalData } from './personal-data';
export { KYC_RETENTION, mediaSettings, ROOM_PHOTO_RETENTION } from './settings';
export { memoryMediaStore, s3MediaStore, type MediaStore } from './store';
