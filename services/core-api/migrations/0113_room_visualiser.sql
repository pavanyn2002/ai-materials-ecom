CREATE TABLE "catalogue_product_textures" (
	"id" text PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"variant_id" text,
	"material" text NOT NULL,
	"media_id" text,
	"colour" text,
	"width_mm" integer,
	"height_mm" integer,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_product_textures_ck" CHECK ("catalogue_product_textures"."material" in ('tile', 'laminate', 'wallpaper', 'paint') and ("catalogue_product_textures"."material" = 'paint') = ("catalogue_product_textures"."colour" is not null) and ("catalogue_product_textures"."material" = 'paint') = ("catalogue_product_textures"."media_id" is null) and ("catalogue_product_textures"."media_id" is null) = ("catalogue_product_textures"."width_mm" is null) and ("catalogue_product_textures"."width_mm" is null) = ("catalogue_product_textures"."height_mm" is null) and ("catalogue_product_textures"."width_mm" is null or ("catalogue_product_textures"."width_mm" between 20 and 5000 and "catalogue_product_textures"."height_mm" between 20 and 5000)) and ("catalogue_product_textures"."colour" is null or "catalogue_product_textures"."colour" ~ '^#[0-9a-f]{6}$'))
);
--> statement-breakpoint
CREATE TABLE "catalogue_room_scenes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"room" text NOT NULL,
	"image_id" text NOT NULL,
	"surfaces" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_room_scenes_ck" CHECK (char_length("catalogue_room_scenes"."name") between 2 and 80 and "catalogue_room_scenes"."status" in ('draft', 'active', 'retired') and "catalogue_room_scenes"."position" between 0 and 10000 and jsonb_array_length("catalogue_room_scenes"."surfaces") <= 6 and ("catalogue_room_scenes"."status" <> 'active' or jsonb_array_length("catalogue_room_scenes"."surfaces") >= 1))
);
--> statement-breakpoint
ALTER TABLE "catalogue_product_textures" ADD CONSTRAINT "catalogue_product_textures_product_id_catalogue_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalogue_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_product_textures" ADD CONSTRAINT "catalogue_product_textures_variant_id_catalogue_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalogue_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_product_textures_product_uq" ON "catalogue_product_textures" USING btree ("product_id") WHERE "catalogue_product_textures"."variant_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_product_textures_variant_uq" ON "catalogue_product_textures" USING btree ("variant_id") WHERE "catalogue_product_textures"."variant_id" is not null;--> statement-breakpoint
CREATE INDEX "catalogue_room_scenes_status_idx" ON "catalogue_room_scenes" USING btree ("status","position");