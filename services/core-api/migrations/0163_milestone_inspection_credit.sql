-- Paid inspections' credit against milestones (docs/design/inspection-fees.md IF5, §6; plan
-- TF-13). Written by hand, as drizzle-kit would write it; its snapshot follows 0162's.
--
-- project_milestones.credit_paise: the part of a milestone's hold that {Brand} pays in from an
-- earned inspection fee (its contribution at Payments): sent with the funding attempt's intent, so a
-- replayed attempt asks the same, and confirmed by the hold's own held event. The customer pays the
-- milestone less it; a refund of the milestone returns it to {Brand}, never to the customer. 0
-- without a credit, so existing milestones are unchanged.
ALTER TABLE "project_milestones" ADD COLUMN "credit_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_credit_ck" CHECK ("project_milestones"."credit_paise" >= 0 and "project_milestones"."credit_paise" < "project_milestones"."amount_paise" + "project_milestones"."fee_paise" + "project_milestones"."fee_gst_paise");
