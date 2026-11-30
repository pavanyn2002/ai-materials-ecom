-- Substitutions approved on BOQ rows (docs/design/grounded-assistance.md §4; plan TD-20).
-- Written by hand, as drizzle-kit would write it. Chained on batch/13's 0191 snapshot; the lane
-- rechains it at the batch (0192 to 0194 are other tasks').
--
-- commerce_boq_substitutions: a buyer's approval that another product replaces a BOQ row's, with
-- the differences as worked out then, those acknowledged, and the AI note shown when one was.
-- Append-only by the code; goes with its BOQ.
CREATE TABLE "commerce_boq_substitutions" (
	"id" text PRIMARY KEY NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"from_variant_id" text NOT NULL,
	"to_variant_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text,
	"quantity" integer NOT NULL,
	"differences" jsonb NOT NULL,
	"acknowledged" text[] DEFAULT '{}' NOT NULL,
	"spec_approval_id" text,
	"ai_call_id" text,
	"ai_model" text,
	"ai_prompt_version" text,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_boq_substitutions_ck" CHECK ("commerce_boq_substitutions"."row_no" between 1 and 1000 and "commerce_boq_substitutions"."quantity" between 1 and 10000000 and "commerce_boq_substitutions"."from_variant_id" <> "commerce_boq_substitutions"."to_variant_id" and jsonb_typeof("commerce_boq_substitutions"."differences") = 'array' and ("commerce_boq_substitutions"."ai_call_id" is null) = ("commerce_boq_substitutions"."ai_model" is null) and ("commerce_boq_substitutions"."ai_call_id" is null) = ("commerce_boq_substitutions"."ai_prompt_version" is null))
);
--> statement-breakpoint
ALTER TABLE "commerce_boq_substitutions" ADD CONSTRAINT "commerce_boq_substitutions_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_boq_substitutions_row_idx" ON "commerce_boq_substitutions" USING btree ("boq_id","row_no","approved_at");
