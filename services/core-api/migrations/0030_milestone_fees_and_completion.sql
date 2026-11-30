ALTER TABLE "project_milestones" ADD COLUMN "fee_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "fee_gst_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A project is completed once its handover milestone is released (docs/design/milestones.md M5).
ALTER TABLE projects DROP CONSTRAINT projects_ck;
--> statement-breakpoint
ALTER TABLE projects ADD CONSTRAINT projects_ck CHECK (
  path IN ('quote', 'package')
  AND status IN ('requested', 'inspected', 'shortlisted', 'quoting', 'contracted', 'completed', 'cancelled')
  AND (path = 'package') = (package_quote_id IS NOT NULL)
  AND pincode ~ '^[1-9][0-9]{5}$'
);
--> statement-breakpoint
ALTER TABLE project_milestones ADD CONSTRAINT project_milestones_fee_ck CHECK (
  fee_paise >= 0 AND fee_gst_paise >= 0
);
