CREATE TABLE "own_rooms" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"media_id" text NOT NULL,
	"segmentation" text NOT NULL,
	"found" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"surfaces" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"layout" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"board_id" text,
	"saved_at" timestamp with time zone,
	"retain_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "own_rooms_ck" CHECK ("own_rooms"."segmentation" in ('waiting', 'requested', 'found', 'none')
        and ("own_rooms"."board_id" is null) = ("own_rooms"."saved_at" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "own_rooms_media_uq" ON "own_rooms" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "own_rooms_owner_idx" ON "own_rooms" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "own_rooms_board_idx" ON "own_rooms" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "own_rooms_retain_idx" ON "own_rooms" USING btree ("retain_until") WHERE "own_rooms"."board_id" is null;