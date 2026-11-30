-- A lead's projects (docs/design/projects.md §12, crm.md §12; TP-14).
--
-- `projects.lead_id` has existed since R1-21 and is now set: by Ops starting a project from a
-- lead, and by a customer's own request joining or opening their number's lead. A handoff looks
-- for the lead's live project under the lead's row lock, project events find their lead by it,
-- and the lead's page lists its projects newest first. No backfill: projects before TP-14 have none.
CREATE INDEX "projects_lead_idx" ON "projects" USING btree ("lead_id","created_at");
