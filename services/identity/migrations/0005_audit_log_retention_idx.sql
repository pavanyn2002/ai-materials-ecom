-- The retention purge erases Identity's access-log audit rows after a year by age (src/retention.ts). The
-- audit_log table is shared from @platform/db-kit, so this index lives here, in Identity only.
CREATE INDEX "audit_log_created_idx" ON "audit_log" USING btree ("created_at");
