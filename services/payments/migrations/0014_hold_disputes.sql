CREATE TABLE "hold_disputes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "hold_disputes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"hold_id" text NOT NULL,
	"dispute_ref" text NOT NULL,
	"opened_by" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"cleared_by" text,
	"cleared_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "hold_disputes_open_uq" ON "hold_disputes" USING btree ("hold_id","opened_by","dispute_ref") WHERE "hold_disputes"."cleared_at" is null;--> statement-breakpoint
CREATE INDEX "hold_disputes_hold_idx" ON "hold_disputes" USING btree ("hold_id");--> statement-breakpoint
-- Disputes raised before R1-52 lived on the hold as one flag and one reference. Each becomes a
-- row, opened by whoever the audit log says raised it, so that party can still clear it; with no
-- audit row it is `legacy`, which only Finance can clear.
INSERT INTO hold_disputes (hold_id, dispute_ref, opened_by, opened_at)
SELECT h.id, coalesce(h.dispute_ref, 'legacy'), coalesce(a.actor_id, 'legacy'),
  coalesce(a.created_at, h.updated_at)
FROM holds h
LEFT JOIN LATERAL (
  SELECT actor_id, created_at FROM audit_log
  WHERE aggregate_type = 'hold' AND aggregate_id = h.id AND action = 'hold.disputed'
  ORDER BY created_at DESC
  LIMIT 1
) a ON true
WHERE h.disputed;
