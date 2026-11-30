DROP INDEX "project_milestones_one_in_money_uq";--> statement-breakpoint
ALTER TABLE "project_decisions" ADD COLUMN "refund_paise" bigint;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "split_refund_paise" bigint;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "split_refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "split_refund_paise" bigint;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "split_refunded_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_one_in_money_uq" ON "project_milestones" USING btree ("project_id") WHERE "project_milestones"."status" in ('funding', 'funded', 'completed', 'approved', 'issue', 'settling');--> statement-breakpoint
ALTER TABLE "project_decisions" ADD CONSTRAINT "project_decisions_split_ck" CHECK (("project_decisions"."kind" in ('milestone_split', 'quick_job_split')) = ("project_decisions"."refund_paise" is not null) and ("project_decisions"."refund_paise" is null or "project_decisions"."refund_paise" > 0));--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_split_ck" CHECK (("project_milestones"."status" <> 'settling' or "project_milestones"."split_refund_paise" is not null) and ("project_milestones"."split_refund_paise" is null or "project_milestones"."split_refund_paise" > 0));--> statement-breakpoint
-- R2-06 (docs/design/dispute-settlement.md §2): a split approved leaves the subject `settling`
-- until its refund is done and the rest released. The hand-written state checks gain it.
ALTER TABLE project_milestones DROP CONSTRAINT project_milestones_status_ck;--> statement-breakpoint
ALTER TABLE project_milestones ADD CONSTRAINT project_milestones_status_ck CHECK (
  status IN ('pending', 'funding', 'funded', 'completed', 'approved', 'issue', 'settling',
    'released', 'cancelled', 'refunding', 'refunded', 'superseded')
  AND kind IN ('work', 'handover')
  AND position > 0
  AND fund_attempt >= 0
);--> statement-breakpoint
ALTER TABLE quick_jobs DROP CONSTRAINT quick_jobs_ck;--> statement-breakpoint
ALTER TABLE quick_jobs ADD CONSTRAINT quick_jobs_ck CHECK (
  status IN ('pending_payment', 'paid', 'assigned', 'accepted', 'completed', 'approved', 'issue',
    'settling', 'released', 'refunding', 'refunded', 'cancelled')
  AND (gst_payer IS NULL OR gst_payer IN ('vendor', 'platform'))
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'staff', 'system'))
  AND minutes BETWEEN 30 AND 480
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND intent_id IS NOT NULL
  AND hold_id IS NOT NULL
  AND (status NOT IN ('assigned', 'accepted', 'completed', 'approved', 'issue', 'settling')
    OR (vendor_org_id IS NOT NULL AND gst_payer IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('completed', 'approved', 'issue', 'settling')
    OR (cardinality(proof_photo_ids) > 0 AND completed_at IS NOT NULL AND auto_release_at IS NOT NULL))
  AND (status <> 'issue' OR issue IS NOT NULL)
  AND (status <> 'settling' OR split_refund_paise IS NOT NULL)
  AND (split_refund_paise IS NULL OR split_refund_paise > 0)
);
