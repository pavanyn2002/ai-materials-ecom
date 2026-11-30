// @platform/kernel: browser-safe building blocks. The server-only logger is at
// `@platform/kernel/logger`.
export {
  financialYear,
  fixedClock,
  istDate,
  istHour,
  systemClock,
  wallTime,
  type Clock,
} from './clock';
export { AppError, ErrorEnvelope, isAppError } from './errors';
export { ID_PREFIXES, idSchema, isId, newId, type Id, type IdPrefix } from './ids';
export { normaliseContact, type ContactKind } from './contact';
export {
  assertFeatureOn,
  DEFAULT_PLATFORM_MODE,
  featureOn,
  featuresOf,
  OPERATOR_OF,
  parsePlatformMode,
  PLATFORM_FEATURE_NAMES,
  PLATFORM_FEATURES,
  PLATFORM_MODES,
  type PlatformFeature,
  type PlatformMode,
} from './platform-mode';
export {
  assertPartOn,
  DEFAULT_EDITION,
  EDITION_PART_NAMES,
  EDITION_PARTS,
  parseEdition,
  partOn,
  partsOf,
  PLATFORM_EDITIONS,
  productOn,
  PRODUCTS,
  type Edition,
  type EditionPart,
  type PartOwner,
  type Product,
} from './edition';
export { SPEC_TAGS, specEdition, specsLeftOut, type SpecTag } from './edition-specs';
export {
  COMBINED_VIEW,
  createEditionHolder,
  EDITION_READ_EVERY_MS,
  editionFrom,
  partOfPath,
  pathOn,
  readEdition,
  type EditionFetch,
  type EditionView,
  type PathParts,
} from './edition-view';
export {
  createRemoteSettings,
  REMOTE_SETTINGS_RETRY_MS,
  REMOTE_SETTINGS_TTL_MS,
  type RemoteNext,
  type RemoteSettings,
  type RemoteSettingsOptions,
  type RemoteValue,
} from './remote-settings';
export { RETENTION_BOUNDS, withinRetention, type RetentionKey } from './retention-bounds';
export { formatInr, formatInrCompact } from './format';
export { Money, MoneyWire, type Currency, type Rounding } from './money';
export { MASK, maskPii, SENSITIVE_KEYS } from './pii';
export { scrubError, scrubErrorText } from './safe-error';

/** An `Idempotency-Key`: a UUID or similar, 8 to 128 letters, digits, `-` or `_`. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
export type { Result } from './result';
export { err, ok } from './result';
export { stateMachine, type StateMachine } from './state-machine';
