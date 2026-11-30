CREATE TABLE "growth_fbt_pairs" (
	"product_id" text NOT NULL,
	"other_product_id" text NOT NULL,
	"together" integer NOT NULL,
	"baskets" integer NOT NULL,
	"run_day" date NOT NULL,
	CONSTRAINT "growth_fbt_pairs_product_id_other_product_id_pk" PRIMARY KEY("product_id","other_product_id"),
	CONSTRAINT "growth_fbt_pairs_ck" CHECK ("growth_fbt_pairs"."product_id" <> "growth_fbt_pairs"."other_product_id" and "growth_fbt_pairs"."together" >= 1 and "growth_fbt_pairs"."baskets" >= "growth_fbt_pairs"."together")
);
--> statement-breakpoint
CREATE TABLE "growth_fbt_runs" (
	"day" date PRIMARY KEY NOT NULL,
	"window_from" date NOT NULL,
	"window_to" date NOT NULL,
	"baskets" integer NOT NULL,
	"pairs" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "growth_fbt_runs_ck" CHECK ("growth_fbt_runs"."window_from" < "growth_fbt_runs"."window_to" and "growth_fbt_runs"."baskets" >= 0 and "growth_fbt_runs"."pairs" >= 0)
);
--> statement-breakpoint
ALTER TABLE "catalogue_collections" ADD COLUMN "rule" jsonb;--> statement-breakpoint
ALTER TABLE "growth_fbt_pairs" ADD CONSTRAINT "growth_fbt_pairs_run_day_growth_fbt_runs_day_fk" FOREIGN KEY ("run_day") REFERENCES "growth_fbt_runs"("day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_fbt_pairs_rank_idx" ON "growth_fbt_pairs" USING btree ("product_id","together" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "catalogue_collections" ADD CONSTRAINT "catalogue_collections_rule_ck" CHECK ("catalogue_collections"."rule" is null or cardinality("catalogue_collections"."product_ids") = 0);