CREATE TABLE "moodboard_items" (
	"id" text PRIMARY KEY NOT NULL,
	"board_id" text NOT NULL,
	"product_id" text NOT NULL,
	"product_slug" text NOT NULL,
	"sku" text,
	"title" text NOT NULL,
	"brand" text NOT NULL,
	"category_name" text NOT NULL,
	"image_url" text,
	"added_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "moodboards" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"client_ref" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "moodboards_ck" CHECK (char_length("moodboards"."name") between 1 and 60
        and ("moodboards"."client_ref" is null or char_length("moodboards"."client_ref") between 8 and 64))
);
--> statement-breakpoint
ALTER TABLE "moodboard_items" ADD CONSTRAINT "moodboard_items_board_id_moodboards_id_fk" FOREIGN KEY ("board_id") REFERENCES "moodboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "moodboard_items_uq" ON "moodboard_items" USING btree ("board_id","product_id",coalesce("sku", ''));--> statement-breakpoint
CREATE INDEX "moodboard_items_board_idx" ON "moodboard_items" USING btree ("board_id","added_at");--> statement-breakpoint
CREATE UNIQUE INDEX "moodboards_client_ref_uq" ON "moodboards" USING btree ("owner_id","client_ref") WHERE "moodboards"."client_ref" is not null;--> statement-breakpoint
CREATE INDEX "moodboards_owner_idx" ON "moodboards" USING btree ("owner_id","updated_at");