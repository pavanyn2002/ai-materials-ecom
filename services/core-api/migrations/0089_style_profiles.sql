CREATE TABLE "growth_style_images" (
	"id" text PRIMARY KEY NOT NULL,
	"media_id" text NOT NULL,
	"style" text NOT NULL,
	"room" text NOT NULL,
	"alt" text NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_style_images_ck" CHECK (char_length("growth_style_images"."alt") between 1 and 120 and "growth_style_images"."status" in ('active', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "growth_style_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"answers" jsonb,
	"quiz_taken_at" timestamp with time zone,
	"quiz_ref" text,
	"learning_since" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_style_profiles_ck" CHECK (("growth_style_profiles"."answers" is null) = ("growth_style_profiles"."quiz_taken_at" is null) and ("growth_style_profiles"."quiz_ref" is null or char_length("growth_style_profiles"."quiz_ref") between 1 and 64))
);
--> statement-breakpoint
CREATE TABLE "growth_style_terms" (
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_style_terms_kind_code_pk" PRIMARY KEY("kind","code"),
	CONSTRAINT "growth_style_terms_ck" CHECK ("growth_style_terms"."kind" in ('style', 'room') and "growth_style_terms"."code" ~ '^[a-z][a-z0-9_]{1,39}$' and char_length("growth_style_terms"."label") between 2 and 60 and "growth_style_terms"."status" in ('active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "catalogue_collections" ADD COLUMN "styles" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogue_collections" ADD COLUMN "rooms" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "growth_style_images_media_uq" ON "growth_style_images" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "growth_style_images_status_idx" ON "growth_style_images" USING btree ("status","style");--> statement-breakpoint
-- The styles of style-quiz.md §9 Q2 and the catalogue's rooms (ST1), as style-rules.ts' defaults.
INSERT INTO "growth_style_terms" ("kind", "code", "label", "position", "created_by", "created_at", "updated_at") VALUES
  ('style', 'modern', 'Modern', 10, 'system', now(), now()),
  ('style', 'minimal', 'Minimal', 20, 'system', now(), now()),
  ('style', 'scandinavian', 'Scandinavian', 30, 'system', now(), now()),
  ('style', 'industrial', 'Industrial', 40, 'system', now(), now()),
  ('style', 'contemporary_indian', 'Contemporary Indian', 50, 'system', now(), now()),
  ('style', 'traditional_indian', 'Traditional Indian', 60, 'system', now(), now()),
  ('style', 'boho', 'Boho', 70, 'system', now(), now()),
  ('style', 'classic', 'Classic', 80, 'system', now(), now()),
  ('room', 'living', 'Living', 10, 'system', now(), now()),
  ('room', 'bedroom', 'Bedroom', 20, 'system', now(), now()),
  ('room', 'kitchen', 'Kitchen', 30, 'system', now(), now()),
  ('room', 'bathroom', 'Bathroom', 40, 'system', now(), now()),
  ('room', 'outdoor', 'Outdoor', 50, 'system', now(), now()),
  ('room', 'commercial', 'Commercial', 60, 'system', now(), now());
