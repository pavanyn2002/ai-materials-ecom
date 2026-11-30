CREATE TABLE "listing_flags" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"product_id" text,
	"check" text NOT NULL,
	"media_id" text,
	"fingerprint" text NOT NULL,
	"detail" jsonb NOT NULL,
	"status" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"note" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "listing_flags_ck" CHECK ("listing_flags"."subject_kind" in ('offer', 'proposal') and "listing_flags"."status" in ('open', 'dismissed', 'cleared') and ("listing_flags"."status" <> 'dismissed' or ("listing_flags"."note" is not null and "listing_flags"."decided_at" is not null)))
);
--> statement-breakpoint
CREATE TABLE "listing_jargon" (
	"id" text PRIMARY KEY NOT NULL,
	"category_id" text,
	"attribute_key" text NOT NULL,
	"term" text NOT NULL,
	"term_key" text NOT NULL,
	"value" text NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "ai_call_id" text;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "ai_prompt_version" text;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "ai_fields" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "media_objects" ADD COLUMN "quality" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_flags_open_uq" ON "listing_flags" USING btree ("subject_kind","subject_id","check",coalesce("media_id", '')) WHERE "listing_flags"."status" = 'open';--> statement-breakpoint
CREATE INDEX "listing_flags_queue_idx" ON "listing_flags" USING btree ("status","opened_at");--> statement-breakpoint
CREATE INDEX "listing_flags_subject_idx" ON "listing_flags" USING btree ("subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "listing_jargon_term_uq" ON "listing_jargon" USING btree (coalesce("category_id", ''),"attribute_key","term_key");--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_proposals_ai_call_uq" ON "catalogue_proposals" USING btree ("ai_call_id") WHERE "catalogue_proposals"."ai_call_id" is not null;--> statement-breakpoint
-- The jargon dictionary's seed (listings/seeds.ts JARGON_SEED; listing-extraction.md §2).
INSERT INTO "listing_jargon" ("id", "category_id", "attribute_key", "term", "term_key", "value", "created_by", "updated_by", "created_at", "updated_at") VALUES
  ('ljg_01M4TJARGN0000000000000001', null, 'finish', 'gloss', 'gloss', 'glossy', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000002', null, 'finish', 'GL', 'gl', 'glossy', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000003', null, 'finish', 'HG', 'hg', 'high_gloss', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000004', null, 'finish', 'matte', 'matte', 'matt', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000005', null, 'finish', 'MT', 'mt', 'matt', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000006', null, 'finish', 'rustic', 'rustic', 'textured', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000007', null, 'material', 'GVT', 'gvt', 'vitrified', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000008', null, 'material', 'PGVT', 'pgvt', 'vitrified', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000009', null, 'material', 'DCVT', 'dcvt', 'vitrified', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000010', null, 'material', 'double charge', 'doublecharge', 'vitrified', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000011', null, 'material', 'marble', 'marble', 'natural_stone', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000012', null, 'material', 'granite', 'granite', 'natural_stone', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000013', null, 'grade', 'BWP', 'bwp', 'bwp', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000014', null, 'grade', 'boiling water proof', 'boilingwaterproof', 'bwp', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000015', null, 'grade', 'BWR', 'bwr', 'bwr', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000016', null, 'grade', 'MR', 'mr', 'mr', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000017', null, 'grade', 'commercial', 'commercial', 'mr', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000018', null, 'grade', 'IS 710', 'is710', 'marine', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000019', null, 'grade', 'FR', 'fr', 'fire_retardant', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000020', null, 'board_type', 'ply', 'ply', 'plywood', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000021', null, 'board_type', 'blockboard', 'blockboard', 'block_board', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000022', null, 'type', 'stone plastic composite', 'stoneplasticcomposite', 'spc', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000023', null, 'type', 'LVT', 'lvt', 'vinyl', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000024', null, 'type', 'engineered', 'engineered', 'engineered_wood', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000025', null, 'material', 'wood plastic composite', 'woodplasticcomposite', 'wpc', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000026', null, 'type', 'EWC', 'ewc', 'wc', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000027', null, 'type', 'commode', 'commode', 'wc', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000028', null, 'type', 'basin', 'basin', 'wash_basin', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000029', null, 'mounting', 'wall hung', 'wallhung', 'wall', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000030', null, 'mounting', 'table top', 'tabletop', 'countertop', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000031', null, 'room', 'toilet', 'toilet', 'bathroom', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000032', null, 'room', 'washroom', 'washroom', 'bathroom', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000033', null, 'room', 'hall', 'hall', 'living', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000034', null, 'size', '1x1', '1x1', '300x300', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000035', null, 'size', '2x2', '2x2', '600x600', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000036', null, 'size', '2x4', '2x4', '600x1200', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000037', null, 'size', '8x4', '8x4', '2440x1220', 'system', 'system', now(), now()),
  ('ljg_01M4TJARGN0000000000000038', null, 'water_resistant', 'waterproof', 'waterproof', 'yes', 'system', 'system', now(), now());
