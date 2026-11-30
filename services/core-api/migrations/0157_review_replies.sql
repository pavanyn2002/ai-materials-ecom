-- Vendors' replies to their reviews (docs/design/reviews.md §11, Q2; TF-10).
--
-- `review_replies`: one reply per review, by the reviewed business, moderated by Ops on the
-- review's published criteria before it shows under the review; shown only while
-- `reviews.replies.enabled` is on (off as shipped). Deleted with its review (a customer's
-- withdrawal) and when the customer's words are erased.
CREATE TABLE "review_replies" (
	"review_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"reject_reason" text,
	"reject_note" text,
	"written_by" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "review_replies_ck" CHECK ("review_replies"."status" in ('pending', 'published', 'rejected')
        and ("review_replies"."status" = 'rejected') = ("review_replies"."reject_reason" is not null)
        and ("review_replies"."status" = 'published') = ("review_replies"."published_at" is not null)
        and char_length("review_replies"."body") between 2 and 1000
        and "review_replies"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "review_replies" ADD CONSTRAINT "review_replies_review_id_customer_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "customer_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_replies_queue_idx" ON "review_replies" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "review_replies_org_idx" ON "review_replies" USING btree ("org_id");
