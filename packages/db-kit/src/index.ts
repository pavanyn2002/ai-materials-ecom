// @platform/db-kit: per-service PostgreSQL access (schema + role per service), migrations and
// the audit log.
export { auditLog, writeAudit, type AuditEntry } from './audit';
export { provisionService, roleFor, type ProvisionOptions } from './provision';
export {
  IDEMPOTENCY_TTL_MS,
  idempotencyKeys,
  idempotent,
  pruneIdempotencyKeys,
  requestHash,
  storedResult,
  type IdempotencyTx,
  type IdempotentResult,
} from './idempotency';
export { createSealer, keyedHash, type Sealer } from './sealing';
export {
  createServiceDb,
  migrateService,
  type MigrateOptions,
  type ServiceDb,
  type ServiceDbOptions,
} from './service-db';
