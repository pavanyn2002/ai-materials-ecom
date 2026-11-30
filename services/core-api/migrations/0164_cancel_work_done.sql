-- Paying the vendor for work done on cancellation (docs/design/milestones.md §3c; plan
-- TF-14, Q-G5). Written by hand, as drizzle-kit would write it; its snapshot follows 0163's.
--
-- project_decisions.allocation: on a request to cancel (kind `project_cancel`) only, the work done
-- Ops valued per held milestone from evidence, `[{ milestoneId, releasePaise, basis, evidenceIds }]`:
-- the vendor is paid `releasePaise` of the milestone's hold, the customer refunded the rest. Two
-- staff members decide it (the request and its approval). Null: every held milestone is refunded
-- in full, as before. The setting projects.cancel.pay_work_done (commercial and dated, the
-- lawyer's to confirm) takes its registry default, so no row is seeded.
ALTER TABLE "project_decisions" ADD COLUMN "allocation" jsonb;--> statement-breakpoint
ALTER TABLE "project_decisions" ADD CONSTRAINT "project_decisions_allocation_ck" CHECK ("project_decisions"."allocation" is null or ("project_decisions"."kind" = 'project_cancel' and jsonb_typeof("project_decisions"."allocation") = 'array' and jsonb_array_length("project_decisions"."allocation") between 1 and 50));
