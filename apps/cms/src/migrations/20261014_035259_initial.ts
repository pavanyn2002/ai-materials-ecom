import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres';

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "cms"."enum_service_pages_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__service_pages_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_cities_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__cities_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_localities_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__localities_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_cost_guides_ranges_unit" AS ENUM('sqft', 'sqm', 'rft', 'rmt', 'nos', 'point', 'set', 'lot', 'kg', 'litre', 'bag', 'day', 'visit', 'hour');
  CREATE TYPE "cms"."enum_cost_guides_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__cost_guides_v_version_ranges_unit" AS ENUM('sqft', 'sqm', 'rft', 'rmt', 'nos', 'point', 'set', 'lot', 'kg', 'litre', 'bag', 'day', 'visit', 'hour');
  CREATE TYPE "cms"."enum__cost_guides_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_material_guides_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__material_guides_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_articles_rooms" AS ENUM('living', 'bedroom', 'kitchen', 'bathroom', 'kids', 'outdoor', 'office');
  CREATE TYPE "cms"."enum_articles_styles" AS ENUM('contemporary', 'minimal', 'traditional', 'industrial', 'scandinavian', 'boho');
  CREATE TYPE "cms"."enum_articles_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__articles_v_version_rooms" AS ENUM('living', 'bedroom', 'kitchen', 'bathroom', 'kids', 'outdoor', 'office');
  CREATE TYPE "cms"."enum__articles_v_version_styles" AS ENUM('contemporary', 'minimal', 'traditional', 'industrial', 'scandinavian', 'boho');
  CREATE TYPE "cms"."enum__articles_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_galleries_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__galleries_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum_homepage_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__homepage_v_version_status" AS ENUM('draft', 'published');
  CREATE TABLE "cms"."editors" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"identity_user_id" varchar NOT NULL,
  	"display_name" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "cms"."media" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"alt" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"url" varchar,
  	"thumbnail_u_r_l" varchar,
  	"filename" varchar,
  	"mime_type" varchar,
  	"filesize" numeric,
  	"width" numeric,
  	"height" numeric,
  	"focal_x" numeric,
  	"focal_y" numeric,
  	"sizes_thumb_url" varchar,
  	"sizes_thumb_width" numeric,
  	"sizes_thumb_height" numeric,
  	"sizes_thumb_mime_type" varchar,
  	"sizes_thumb_filesize" numeric,
  	"sizes_thumb_filename" varchar,
  	"sizes_card_url" varchar,
  	"sizes_card_width" numeric,
  	"sizes_card_height" numeric,
  	"sizes_card_mime_type" varchar,
  	"sizes_card_filesize" numeric,
  	"sizes_card_filename" varchar,
  	"sizes_hero_url" varchar,
  	"sizes_hero_width" numeric,
  	"sizes_hero_height" numeric,
  	"sizes_hero_mime_type" varchar,
  	"sizes_hero_filesize" numeric,
  	"sizes_hero_filename" varchar
  );
  
  CREATE TABLE "cms"."redirects" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"from" varchar NOT NULL,
  	"to" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "cms"."service_pages_faqs" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"question" varchar,
  	"answer" varchar
  );
  
  CREATE TABLE "cms"."service_pages" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"service_code" varchar,
  	"summary" varchar,
  	"body" jsonb,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_service_pages_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."_service_pages_v_version_faqs" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"question" varchar,
  	"answer" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_service_pages_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_service_code" varchar,
  	"version_summary" varchar,
  	"version_body" jsonb,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__service_pages_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."cities" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar,
  	"slug" varchar,
  	"state" varchar,
  	"served" boolean DEFAULT false,
  	"intro" jsonb,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_cities_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."_cities_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_name" varchar,
  	"version_slug" varchar,
  	"version_state" varchar,
  	"version_served" boolean DEFAULT false,
  	"version_intro" jsonb,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__cities_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."localities" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"city_id" integer,
  	"name" varchar,
  	"slug" varchar,
  	"intro" varchar,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_localities_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."localities_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."_localities_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_city_id" integer,
  	"version_name" varchar,
  	"version_slug" varchar,
  	"version_intro" varchar,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__localities_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."_localities_v_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."cost_guides_ranges" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"label" varchar,
  	"min_rupees" numeric,
  	"max_rupees" numeric,
  	"unit" "cms"."enum_cost_guides_ranges_unit"
  );
  
  CREATE TABLE "cms"."cost_guides" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"service_code" varchar,
  	"city_id" integer,
  	"drivers" varchar,
  	"reviewed_on" timestamp(3) with time zone,
  	"body" jsonb,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_cost_guides_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."_cost_guides_v_version_ranges" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"label" varchar,
  	"min_rupees" numeric,
  	"max_rupees" numeric,
  	"unit" "cms"."enum__cost_guides_v_version_ranges_unit",
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_cost_guides_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_service_code" varchar,
  	"version_city_id" integer,
  	"version_drivers" varchar,
  	"version_reviewed_on" timestamp(3) with time zone,
  	"version_body" jsonb,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__cost_guides_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."material_guides" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"category_slug" varchar,
  	"body" jsonb,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_material_guides_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."material_guides_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."_material_guides_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_category_slug" varchar,
  	"version_body" jsonb,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__material_guides_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."_material_guides_v_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."articles_rooms" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "cms"."enum_articles_rooms",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "cms"."articles_styles" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "cms"."enum_articles_styles",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "cms"."articles" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"cover_id" integer,
  	"excerpt" varchar,
  	"body" jsonb,
  	"author" varchar,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_articles_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."_articles_v_version_rooms" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "cms"."enum__articles_v_version_rooms",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "cms"."_articles_v_version_styles" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "cms"."enum__articles_v_version_styles",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "cms"."_articles_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_cover_id" integer,
  	"version_excerpt" varchar,
  	"version_body" jsonb,
  	"version_author" varchar,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__articles_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."galleries_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"caption" varchar
  );
  
  CREATE TABLE "cms"."galleries" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"city_id" integer,
  	"locality_id" integer,
  	"story" jsonb,
  	"project_ref" varchar,
  	"consent_ref" varchar,
  	"consent_checked_at" timestamp(3) with time zone,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_galleries_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."galleries_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."_galleries_v_version_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"caption" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_galleries_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_city_id" integer,
  	"version_locality_id" integer,
  	"version_story" jsonb,
  	"version_project_ref" varchar,
  	"version_consent_ref" varchar,
  	"version_consent_checked_at" timestamp(3) with time zone,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__galleries_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."_galleries_v_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."payload_kv" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar NOT NULL,
  	"data" jsonb NOT NULL
  );
  
  CREATE TABLE "cms"."payload_locked_documents" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"global_slug" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "cms"."payload_locked_documents_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"editors_id" integer,
  	"media_id" integer,
  	"redirects_id" integer,
  	"service_pages_id" integer,
  	"cities_id" integer,
  	"localities_id" integer,
  	"cost_guides_id" integer,
  	"material_guides_id" integer,
  	"articles_id" integer,
  	"galleries_id" integer
  );
  
  CREATE TABLE "cms"."payload_preferences" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar,
  	"value" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "cms"."payload_preferences_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"editors_id" integer
  );
  
  CREATE TABLE "cms"."payload_migrations" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar,
  	"batch" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "cms"."homepage_featured_services" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"service_code" varchar
  );
  
  CREATE TABLE "cms"."homepage" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"hero_title" varchar,
  	"hero_text" varchar,
  	"meta_title" varchar,
  	"meta_description" varchar,
  	"meta_image_id" integer,
  	"_status" "cms"."enum_homepage_status" DEFAULT 'draft',
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "cms"."homepage_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."homepage_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"articles_id" integer,
  	"galleries_id" integer
  );
  
  CREATE TABLE "cms"."_homepage_v_version_featured_services" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"service_code" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_homepage_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"version_hero_title" varchar,
  	"version_hero_text" varchar,
  	"version_meta_title" varchar,
  	"version_meta_description" varchar,
  	"version_meta_image_id" integer,
  	"version__status" "cms"."enum__homepage_v_version_status" DEFAULT 'draft',
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "cms"."_homepage_v_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "cms"."_homepage_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"articles_id" integer,
  	"galleries_id" integer
  );
  
  ALTER TABLE "cms"."service_pages_faqs" ADD CONSTRAINT "service_pages_faqs_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."service_pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."service_pages" ADD CONSTRAINT "service_pages_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_service_pages_v_version_faqs" ADD CONSTRAINT "_service_pages_v_version_faqs_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_service_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_service_pages_v" ADD CONSTRAINT "_service_pages_v_parent_id_service_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."service_pages"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_service_pages_v" ADD CONSTRAINT "_service_pages_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."cities" ADD CONSTRAINT "cities_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_cities_v" ADD CONSTRAINT "_cities_v_parent_id_cities_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_cities_v" ADD CONSTRAINT "_cities_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."localities" ADD CONSTRAINT "localities_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."localities" ADD CONSTRAINT "localities_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."localities_texts" ADD CONSTRAINT "localities_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."localities"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_localities_v" ADD CONSTRAINT "_localities_v_parent_id_localities_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."localities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_localities_v" ADD CONSTRAINT "_localities_v_version_city_id_cities_id_fk" FOREIGN KEY ("version_city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_localities_v" ADD CONSTRAINT "_localities_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_localities_v_texts" ADD CONSTRAINT "_localities_v_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_localities_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."cost_guides_ranges" ADD CONSTRAINT "cost_guides_ranges_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."cost_guides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."cost_guides" ADD CONSTRAINT "cost_guides_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."cost_guides" ADD CONSTRAINT "cost_guides_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_cost_guides_v_version_ranges" ADD CONSTRAINT "_cost_guides_v_version_ranges_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_cost_guides_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_cost_guides_v" ADD CONSTRAINT "_cost_guides_v_parent_id_cost_guides_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."cost_guides"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_cost_guides_v" ADD CONSTRAINT "_cost_guides_v_version_city_id_cities_id_fk" FOREIGN KEY ("version_city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_cost_guides_v" ADD CONSTRAINT "_cost_guides_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."material_guides" ADD CONSTRAINT "material_guides_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."material_guides_texts" ADD CONSTRAINT "material_guides_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."material_guides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_material_guides_v" ADD CONSTRAINT "_material_guides_v_parent_id_material_guides_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."material_guides"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_material_guides_v" ADD CONSTRAINT "_material_guides_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_material_guides_v_texts" ADD CONSTRAINT "_material_guides_v_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_material_guides_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."articles_rooms" ADD CONSTRAINT "articles_rooms_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."articles_styles" ADD CONSTRAINT "articles_styles_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."articles" ADD CONSTRAINT "articles_cover_id_media_id_fk" FOREIGN KEY ("cover_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."articles" ADD CONSTRAINT "articles_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_articles_v_version_rooms" ADD CONSTRAINT "_articles_v_version_rooms_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_articles_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_articles_v_version_styles" ADD CONSTRAINT "_articles_v_version_styles_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_articles_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_articles_v" ADD CONSTRAINT "_articles_v_parent_id_articles_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."articles"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_articles_v" ADD CONSTRAINT "_articles_v_version_cover_id_media_id_fk" FOREIGN KEY ("version_cover_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_articles_v" ADD CONSTRAINT "_articles_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."galleries_images" ADD CONSTRAINT "galleries_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."galleries_images" ADD CONSTRAINT "galleries_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."galleries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."galleries" ADD CONSTRAINT "galleries_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."galleries" ADD CONSTRAINT "galleries_locality_id_localities_id_fk" FOREIGN KEY ("locality_id") REFERENCES "cms"."localities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."galleries" ADD CONSTRAINT "galleries_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."galleries_texts" ADD CONSTRAINT "galleries_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."galleries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v_version_images" ADD CONSTRAINT "_galleries_v_version_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v_version_images" ADD CONSTRAINT "_galleries_v_version_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_galleries_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v" ADD CONSTRAINT "_galleries_v_parent_id_galleries_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."galleries"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v" ADD CONSTRAINT "_galleries_v_version_city_id_cities_id_fk" FOREIGN KEY ("version_city_id") REFERENCES "cms"."cities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v" ADD CONSTRAINT "_galleries_v_version_locality_id_localities_id_fk" FOREIGN KEY ("version_locality_id") REFERENCES "cms"."localities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v" ADD CONSTRAINT "_galleries_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_galleries_v_texts" ADD CONSTRAINT "_galleries_v_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_galleries_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."payload_locked_documents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_editors_fk" FOREIGN KEY ("editors_id") REFERENCES "cms"."editors"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_media_fk" FOREIGN KEY ("media_id") REFERENCES "cms"."media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_redirects_fk" FOREIGN KEY ("redirects_id") REFERENCES "cms"."redirects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_service_pages_fk" FOREIGN KEY ("service_pages_id") REFERENCES "cms"."service_pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_cities_fk" FOREIGN KEY ("cities_id") REFERENCES "cms"."cities"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_localities_fk" FOREIGN KEY ("localities_id") REFERENCES "cms"."localities"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_cost_guides_fk" FOREIGN KEY ("cost_guides_id") REFERENCES "cms"."cost_guides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_material_guides_fk" FOREIGN KEY ("material_guides_id") REFERENCES "cms"."material_guides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_articles_fk" FOREIGN KEY ("articles_id") REFERENCES "cms"."articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_galleries_fk" FOREIGN KEY ("galleries_id") REFERENCES "cms"."galleries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."payload_preferences"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_editors_fk" FOREIGN KEY ("editors_id") REFERENCES "cms"."editors"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."homepage_featured_services" ADD CONSTRAINT "homepage_featured_services_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."homepage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."homepage" ADD CONSTRAINT "homepage_meta_image_id_media_id_fk" FOREIGN KEY ("meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."homepage_texts" ADD CONSTRAINT "homepage_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."homepage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."homepage_rels" ADD CONSTRAINT "homepage_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."homepage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."homepage_rels" ADD CONSTRAINT "homepage_rels_articles_fk" FOREIGN KEY ("articles_id") REFERENCES "cms"."articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."homepage_rels" ADD CONSTRAINT "homepage_rels_galleries_fk" FOREIGN KEY ("galleries_id") REFERENCES "cms"."galleries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v_version_featured_services" ADD CONSTRAINT "_homepage_v_version_featured_services_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_homepage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v" ADD CONSTRAINT "_homepage_v_version_meta_image_id_media_id_fk" FOREIGN KEY ("version_meta_image_id") REFERENCES "cms"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v_texts" ADD CONSTRAINT "_homepage_v_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_homepage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v_rels" ADD CONSTRAINT "_homepage_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."_homepage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v_rels" ADD CONSTRAINT "_homepage_v_rels_articles_fk" FOREIGN KEY ("articles_id") REFERENCES "cms"."articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_homepage_v_rels" ADD CONSTRAINT "_homepage_v_rels_galleries_fk" FOREIGN KEY ("galleries_id") REFERENCES "cms"."galleries"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "editors_identity_user_id_idx" ON "cms"."editors" USING btree ("identity_user_id");
  CREATE INDEX "editors_updated_at_idx" ON "cms"."editors" USING btree ("updated_at");
  CREATE INDEX "editors_created_at_idx" ON "cms"."editors" USING btree ("created_at");
  CREATE INDEX "media_updated_at_idx" ON "cms"."media" USING btree ("updated_at");
  CREATE INDEX "media_created_at_idx" ON "cms"."media" USING btree ("created_at");
  CREATE UNIQUE INDEX "media_filename_idx" ON "cms"."media" USING btree ("filename");
  CREATE INDEX "media_sizes_thumb_sizes_thumb_filename_idx" ON "cms"."media" USING btree ("sizes_thumb_filename");
  CREATE INDEX "media_sizes_card_sizes_card_filename_idx" ON "cms"."media" USING btree ("sizes_card_filename");
  CREATE INDEX "media_sizes_hero_sizes_hero_filename_idx" ON "cms"."media" USING btree ("sizes_hero_filename");
  CREATE UNIQUE INDEX "redirects_from_idx" ON "cms"."redirects" USING btree ("from");
  CREATE INDEX "redirects_updated_at_idx" ON "cms"."redirects" USING btree ("updated_at");
  CREATE INDEX "redirects_created_at_idx" ON "cms"."redirects" USING btree ("created_at");
  CREATE INDEX "service_pages_faqs_order_idx" ON "cms"."service_pages_faqs" USING btree ("_order");
  CREATE INDEX "service_pages_faqs_parent_id_idx" ON "cms"."service_pages_faqs" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "service_pages_slug_idx" ON "cms"."service_pages" USING btree ("slug");
  CREATE INDEX "service_pages_meta_meta_image_idx" ON "cms"."service_pages" USING btree ("meta_image_id");
  CREATE INDEX "service_pages_updated_at_idx" ON "cms"."service_pages" USING btree ("updated_at");
  CREATE INDEX "service_pages_created_at_idx" ON "cms"."service_pages" USING btree ("created_at");
  CREATE INDEX "service_pages__status_idx" ON "cms"."service_pages" USING btree ("_status");
  CREATE INDEX "_service_pages_v_version_faqs_order_idx" ON "cms"."_service_pages_v_version_faqs" USING btree ("_order");
  CREATE INDEX "_service_pages_v_version_faqs_parent_id_idx" ON "cms"."_service_pages_v_version_faqs" USING btree ("_parent_id");
  CREATE INDEX "_service_pages_v_parent_idx" ON "cms"."_service_pages_v" USING btree ("parent_id");
  CREATE INDEX "_service_pages_v_version_version_slug_idx" ON "cms"."_service_pages_v" USING btree ("version_slug");
  CREATE INDEX "_service_pages_v_version_meta_version_meta_image_idx" ON "cms"."_service_pages_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_service_pages_v_version_version_updated_at_idx" ON "cms"."_service_pages_v" USING btree ("version_updated_at");
  CREATE INDEX "_service_pages_v_version_version_created_at_idx" ON "cms"."_service_pages_v" USING btree ("version_created_at");
  CREATE INDEX "_service_pages_v_version_version__status_idx" ON "cms"."_service_pages_v" USING btree ("version__status");
  CREATE INDEX "_service_pages_v_created_at_idx" ON "cms"."_service_pages_v" USING btree ("created_at");
  CREATE INDEX "_service_pages_v_updated_at_idx" ON "cms"."_service_pages_v" USING btree ("updated_at");
  CREATE INDEX "_service_pages_v_latest_idx" ON "cms"."_service_pages_v" USING btree ("latest");
  CREATE UNIQUE INDEX "cities_slug_idx" ON "cms"."cities" USING btree ("slug");
  CREATE INDEX "cities_meta_meta_image_idx" ON "cms"."cities" USING btree ("meta_image_id");
  CREATE INDEX "cities_updated_at_idx" ON "cms"."cities" USING btree ("updated_at");
  CREATE INDEX "cities_created_at_idx" ON "cms"."cities" USING btree ("created_at");
  CREATE INDEX "cities__status_idx" ON "cms"."cities" USING btree ("_status");
  CREATE INDEX "_cities_v_parent_idx" ON "cms"."_cities_v" USING btree ("parent_id");
  CREATE INDEX "_cities_v_version_version_slug_idx" ON "cms"."_cities_v" USING btree ("version_slug");
  CREATE INDEX "_cities_v_version_meta_version_meta_image_idx" ON "cms"."_cities_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_cities_v_version_version_updated_at_idx" ON "cms"."_cities_v" USING btree ("version_updated_at");
  CREATE INDEX "_cities_v_version_version_created_at_idx" ON "cms"."_cities_v" USING btree ("version_created_at");
  CREATE INDEX "_cities_v_version_version__status_idx" ON "cms"."_cities_v" USING btree ("version__status");
  CREATE INDEX "_cities_v_created_at_idx" ON "cms"."_cities_v" USING btree ("created_at");
  CREATE INDEX "_cities_v_updated_at_idx" ON "cms"."_cities_v" USING btree ("updated_at");
  CREATE INDEX "_cities_v_latest_idx" ON "cms"."_cities_v" USING btree ("latest");
  CREATE INDEX "localities_city_idx" ON "cms"."localities" USING btree ("city_id");
  CREATE UNIQUE INDEX "localities_slug_idx" ON "cms"."localities" USING btree ("slug");
  CREATE INDEX "localities_meta_meta_image_idx" ON "cms"."localities" USING btree ("meta_image_id");
  CREATE INDEX "localities_updated_at_idx" ON "cms"."localities" USING btree ("updated_at");
  CREATE INDEX "localities_created_at_idx" ON "cms"."localities" USING btree ("created_at");
  CREATE INDEX "localities__status_idx" ON "cms"."localities" USING btree ("_status");
  CREATE INDEX "localities_texts_order_parent" ON "cms"."localities_texts" USING btree ("order","parent_id");
  CREATE INDEX "_localities_v_parent_idx" ON "cms"."_localities_v" USING btree ("parent_id");
  CREATE INDEX "_localities_v_version_version_city_idx" ON "cms"."_localities_v" USING btree ("version_city_id");
  CREATE INDEX "_localities_v_version_version_slug_idx" ON "cms"."_localities_v" USING btree ("version_slug");
  CREATE INDEX "_localities_v_version_meta_version_meta_image_idx" ON "cms"."_localities_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_localities_v_version_version_updated_at_idx" ON "cms"."_localities_v" USING btree ("version_updated_at");
  CREATE INDEX "_localities_v_version_version_created_at_idx" ON "cms"."_localities_v" USING btree ("version_created_at");
  CREATE INDEX "_localities_v_version_version__status_idx" ON "cms"."_localities_v" USING btree ("version__status");
  CREATE INDEX "_localities_v_created_at_idx" ON "cms"."_localities_v" USING btree ("created_at");
  CREATE INDEX "_localities_v_updated_at_idx" ON "cms"."_localities_v" USING btree ("updated_at");
  CREATE INDEX "_localities_v_latest_idx" ON "cms"."_localities_v" USING btree ("latest");
  CREATE INDEX "_localities_v_texts_order_parent" ON "cms"."_localities_v_texts" USING btree ("order","parent_id");
  CREATE INDEX "cost_guides_ranges_order_idx" ON "cms"."cost_guides_ranges" USING btree ("_order");
  CREATE INDEX "cost_guides_ranges_parent_id_idx" ON "cms"."cost_guides_ranges" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "cost_guides_slug_idx" ON "cms"."cost_guides" USING btree ("slug");
  CREATE INDEX "cost_guides_city_idx" ON "cms"."cost_guides" USING btree ("city_id");
  CREATE INDEX "cost_guides_meta_meta_image_idx" ON "cms"."cost_guides" USING btree ("meta_image_id");
  CREATE INDEX "cost_guides_updated_at_idx" ON "cms"."cost_guides" USING btree ("updated_at");
  CREATE INDEX "cost_guides_created_at_idx" ON "cms"."cost_guides" USING btree ("created_at");
  CREATE INDEX "cost_guides__status_idx" ON "cms"."cost_guides" USING btree ("_status");
  CREATE INDEX "_cost_guides_v_version_ranges_order_idx" ON "cms"."_cost_guides_v_version_ranges" USING btree ("_order");
  CREATE INDEX "_cost_guides_v_version_ranges_parent_id_idx" ON "cms"."_cost_guides_v_version_ranges" USING btree ("_parent_id");
  CREATE INDEX "_cost_guides_v_parent_idx" ON "cms"."_cost_guides_v" USING btree ("parent_id");
  CREATE INDEX "_cost_guides_v_version_version_slug_idx" ON "cms"."_cost_guides_v" USING btree ("version_slug");
  CREATE INDEX "_cost_guides_v_version_version_city_idx" ON "cms"."_cost_guides_v" USING btree ("version_city_id");
  CREATE INDEX "_cost_guides_v_version_meta_version_meta_image_idx" ON "cms"."_cost_guides_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_cost_guides_v_version_version_updated_at_idx" ON "cms"."_cost_guides_v" USING btree ("version_updated_at");
  CREATE INDEX "_cost_guides_v_version_version_created_at_idx" ON "cms"."_cost_guides_v" USING btree ("version_created_at");
  CREATE INDEX "_cost_guides_v_version_version__status_idx" ON "cms"."_cost_guides_v" USING btree ("version__status");
  CREATE INDEX "_cost_guides_v_created_at_idx" ON "cms"."_cost_guides_v" USING btree ("created_at");
  CREATE INDEX "_cost_guides_v_updated_at_idx" ON "cms"."_cost_guides_v" USING btree ("updated_at");
  CREATE INDEX "_cost_guides_v_latest_idx" ON "cms"."_cost_guides_v" USING btree ("latest");
  CREATE UNIQUE INDEX "material_guides_slug_idx" ON "cms"."material_guides" USING btree ("slug");
  CREATE INDEX "material_guides_meta_meta_image_idx" ON "cms"."material_guides" USING btree ("meta_image_id");
  CREATE INDEX "material_guides_updated_at_idx" ON "cms"."material_guides" USING btree ("updated_at");
  CREATE INDEX "material_guides_created_at_idx" ON "cms"."material_guides" USING btree ("created_at");
  CREATE INDEX "material_guides__status_idx" ON "cms"."material_guides" USING btree ("_status");
  CREATE INDEX "material_guides_texts_order_parent" ON "cms"."material_guides_texts" USING btree ("order","parent_id");
  CREATE INDEX "_material_guides_v_parent_idx" ON "cms"."_material_guides_v" USING btree ("parent_id");
  CREATE INDEX "_material_guides_v_version_version_slug_idx" ON "cms"."_material_guides_v" USING btree ("version_slug");
  CREATE INDEX "_material_guides_v_version_meta_version_meta_image_idx" ON "cms"."_material_guides_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_material_guides_v_version_version_updated_at_idx" ON "cms"."_material_guides_v" USING btree ("version_updated_at");
  CREATE INDEX "_material_guides_v_version_version_created_at_idx" ON "cms"."_material_guides_v" USING btree ("version_created_at");
  CREATE INDEX "_material_guides_v_version_version__status_idx" ON "cms"."_material_guides_v" USING btree ("version__status");
  CREATE INDEX "_material_guides_v_created_at_idx" ON "cms"."_material_guides_v" USING btree ("created_at");
  CREATE INDEX "_material_guides_v_updated_at_idx" ON "cms"."_material_guides_v" USING btree ("updated_at");
  CREATE INDEX "_material_guides_v_latest_idx" ON "cms"."_material_guides_v" USING btree ("latest");
  CREATE INDEX "_material_guides_v_texts_order_parent" ON "cms"."_material_guides_v_texts" USING btree ("order","parent_id");
  CREATE INDEX "articles_rooms_order_idx" ON "cms"."articles_rooms" USING btree ("order");
  CREATE INDEX "articles_rooms_parent_idx" ON "cms"."articles_rooms" USING btree ("parent_id");
  CREATE INDEX "articles_styles_order_idx" ON "cms"."articles_styles" USING btree ("order");
  CREATE INDEX "articles_styles_parent_idx" ON "cms"."articles_styles" USING btree ("parent_id");
  CREATE UNIQUE INDEX "articles_slug_idx" ON "cms"."articles" USING btree ("slug");
  CREATE INDEX "articles_cover_idx" ON "cms"."articles" USING btree ("cover_id");
  CREATE INDEX "articles_meta_meta_image_idx" ON "cms"."articles" USING btree ("meta_image_id");
  CREATE INDEX "articles_updated_at_idx" ON "cms"."articles" USING btree ("updated_at");
  CREATE INDEX "articles_created_at_idx" ON "cms"."articles" USING btree ("created_at");
  CREATE INDEX "articles__status_idx" ON "cms"."articles" USING btree ("_status");
  CREATE INDEX "_articles_v_version_rooms_order_idx" ON "cms"."_articles_v_version_rooms" USING btree ("order");
  CREATE INDEX "_articles_v_version_rooms_parent_idx" ON "cms"."_articles_v_version_rooms" USING btree ("parent_id");
  CREATE INDEX "_articles_v_version_styles_order_idx" ON "cms"."_articles_v_version_styles" USING btree ("order");
  CREATE INDEX "_articles_v_version_styles_parent_idx" ON "cms"."_articles_v_version_styles" USING btree ("parent_id");
  CREATE INDEX "_articles_v_parent_idx" ON "cms"."_articles_v" USING btree ("parent_id");
  CREATE INDEX "_articles_v_version_version_slug_idx" ON "cms"."_articles_v" USING btree ("version_slug");
  CREATE INDEX "_articles_v_version_version_cover_idx" ON "cms"."_articles_v" USING btree ("version_cover_id");
  CREATE INDEX "_articles_v_version_meta_version_meta_image_idx" ON "cms"."_articles_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_articles_v_version_version_updated_at_idx" ON "cms"."_articles_v" USING btree ("version_updated_at");
  CREATE INDEX "_articles_v_version_version_created_at_idx" ON "cms"."_articles_v" USING btree ("version_created_at");
  CREATE INDEX "_articles_v_version_version__status_idx" ON "cms"."_articles_v" USING btree ("version__status");
  CREATE INDEX "_articles_v_created_at_idx" ON "cms"."_articles_v" USING btree ("created_at");
  CREATE INDEX "_articles_v_updated_at_idx" ON "cms"."_articles_v" USING btree ("updated_at");
  CREATE INDEX "_articles_v_latest_idx" ON "cms"."_articles_v" USING btree ("latest");
  CREATE INDEX "galleries_images_order_idx" ON "cms"."galleries_images" USING btree ("_order");
  CREATE INDEX "galleries_images_parent_id_idx" ON "cms"."galleries_images" USING btree ("_parent_id");
  CREATE INDEX "galleries_images_image_idx" ON "cms"."galleries_images" USING btree ("image_id");
  CREATE UNIQUE INDEX "galleries_slug_idx" ON "cms"."galleries" USING btree ("slug");
  CREATE INDEX "galleries_city_idx" ON "cms"."galleries" USING btree ("city_id");
  CREATE INDEX "galleries_locality_idx" ON "cms"."galleries" USING btree ("locality_id");
  CREATE INDEX "galleries_meta_meta_image_idx" ON "cms"."galleries" USING btree ("meta_image_id");
  CREATE INDEX "galleries_updated_at_idx" ON "cms"."galleries" USING btree ("updated_at");
  CREATE INDEX "galleries_created_at_idx" ON "cms"."galleries" USING btree ("created_at");
  CREATE INDEX "galleries__status_idx" ON "cms"."galleries" USING btree ("_status");
  CREATE INDEX "galleries_texts_order_parent" ON "cms"."galleries_texts" USING btree ("order","parent_id");
  CREATE INDEX "_galleries_v_version_images_order_idx" ON "cms"."_galleries_v_version_images" USING btree ("_order");
  CREATE INDEX "_galleries_v_version_images_parent_id_idx" ON "cms"."_galleries_v_version_images" USING btree ("_parent_id");
  CREATE INDEX "_galleries_v_version_images_image_idx" ON "cms"."_galleries_v_version_images" USING btree ("image_id");
  CREATE INDEX "_galleries_v_parent_idx" ON "cms"."_galleries_v" USING btree ("parent_id");
  CREATE INDEX "_galleries_v_version_version_slug_idx" ON "cms"."_galleries_v" USING btree ("version_slug");
  CREATE INDEX "_galleries_v_version_version_city_idx" ON "cms"."_galleries_v" USING btree ("version_city_id");
  CREATE INDEX "_galleries_v_version_version_locality_idx" ON "cms"."_galleries_v" USING btree ("version_locality_id");
  CREATE INDEX "_galleries_v_version_meta_version_meta_image_idx" ON "cms"."_galleries_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_galleries_v_version_version_updated_at_idx" ON "cms"."_galleries_v" USING btree ("version_updated_at");
  CREATE INDEX "_galleries_v_version_version_created_at_idx" ON "cms"."_galleries_v" USING btree ("version_created_at");
  CREATE INDEX "_galleries_v_version_version__status_idx" ON "cms"."_galleries_v" USING btree ("version__status");
  CREATE INDEX "_galleries_v_created_at_idx" ON "cms"."_galleries_v" USING btree ("created_at");
  CREATE INDEX "_galleries_v_updated_at_idx" ON "cms"."_galleries_v" USING btree ("updated_at");
  CREATE INDEX "_galleries_v_latest_idx" ON "cms"."_galleries_v" USING btree ("latest");
  CREATE INDEX "_galleries_v_texts_order_parent" ON "cms"."_galleries_v_texts" USING btree ("order","parent_id");
  CREATE UNIQUE INDEX "payload_kv_key_idx" ON "cms"."payload_kv" USING btree ("key");
  CREATE INDEX "payload_locked_documents_global_slug_idx" ON "cms"."payload_locked_documents" USING btree ("global_slug");
  CREATE INDEX "payload_locked_documents_updated_at_idx" ON "cms"."payload_locked_documents" USING btree ("updated_at");
  CREATE INDEX "payload_locked_documents_created_at_idx" ON "cms"."payload_locked_documents" USING btree ("created_at");
  CREATE INDEX "payload_locked_documents_rels_order_idx" ON "cms"."payload_locked_documents_rels" USING btree ("order");
  CREATE INDEX "payload_locked_documents_rels_parent_idx" ON "cms"."payload_locked_documents_rels" USING btree ("parent_id");
  CREATE INDEX "payload_locked_documents_rels_path_idx" ON "cms"."payload_locked_documents_rels" USING btree ("path");
  CREATE INDEX "payload_locked_documents_rels_editors_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("editors_id");
  CREATE INDEX "payload_locked_documents_rels_media_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("media_id");
  CREATE INDEX "payload_locked_documents_rels_redirects_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("redirects_id");
  CREATE INDEX "payload_locked_documents_rels_service_pages_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("service_pages_id");
  CREATE INDEX "payload_locked_documents_rels_cities_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("cities_id");
  CREATE INDEX "payload_locked_documents_rels_localities_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("localities_id");
  CREATE INDEX "payload_locked_documents_rels_cost_guides_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("cost_guides_id");
  CREATE INDEX "payload_locked_documents_rels_material_guides_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("material_guides_id");
  CREATE INDEX "payload_locked_documents_rels_articles_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("articles_id");
  CREATE INDEX "payload_locked_documents_rels_galleries_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("galleries_id");
  CREATE INDEX "payload_preferences_key_idx" ON "cms"."payload_preferences" USING btree ("key");
  CREATE INDEX "payload_preferences_updated_at_idx" ON "cms"."payload_preferences" USING btree ("updated_at");
  CREATE INDEX "payload_preferences_created_at_idx" ON "cms"."payload_preferences" USING btree ("created_at");
  CREATE INDEX "payload_preferences_rels_order_idx" ON "cms"."payload_preferences_rels" USING btree ("order");
  CREATE INDEX "payload_preferences_rels_parent_idx" ON "cms"."payload_preferences_rels" USING btree ("parent_id");
  CREATE INDEX "payload_preferences_rels_path_idx" ON "cms"."payload_preferences_rels" USING btree ("path");
  CREATE INDEX "payload_preferences_rels_editors_id_idx" ON "cms"."payload_preferences_rels" USING btree ("editors_id");
  CREATE INDEX "payload_migrations_updated_at_idx" ON "cms"."payload_migrations" USING btree ("updated_at");
  CREATE INDEX "payload_migrations_created_at_idx" ON "cms"."payload_migrations" USING btree ("created_at");
  CREATE INDEX "homepage_featured_services_order_idx" ON "cms"."homepage_featured_services" USING btree ("_order");
  CREATE INDEX "homepage_featured_services_parent_id_idx" ON "cms"."homepage_featured_services" USING btree ("_parent_id");
  CREATE INDEX "homepage_meta_meta_image_idx" ON "cms"."homepage" USING btree ("meta_image_id");
  CREATE INDEX "homepage__status_idx" ON "cms"."homepage" USING btree ("_status");
  CREATE INDEX "homepage_texts_order_parent" ON "cms"."homepage_texts" USING btree ("order","parent_id");
  CREATE INDEX "homepage_rels_order_idx" ON "cms"."homepage_rels" USING btree ("order");
  CREATE INDEX "homepage_rels_parent_idx" ON "cms"."homepage_rels" USING btree ("parent_id");
  CREATE INDEX "homepage_rels_path_idx" ON "cms"."homepage_rels" USING btree ("path");
  CREATE INDEX "homepage_rels_articles_id_idx" ON "cms"."homepage_rels" USING btree ("articles_id");
  CREATE INDEX "homepage_rels_galleries_id_idx" ON "cms"."homepage_rels" USING btree ("galleries_id");
  CREATE INDEX "_homepage_v_version_featured_services_order_idx" ON "cms"."_homepage_v_version_featured_services" USING btree ("_order");
  CREATE INDEX "_homepage_v_version_featured_services_parent_id_idx" ON "cms"."_homepage_v_version_featured_services" USING btree ("_parent_id");
  CREATE INDEX "_homepage_v_version_meta_version_meta_image_idx" ON "cms"."_homepage_v" USING btree ("version_meta_image_id");
  CREATE INDEX "_homepage_v_version_version__status_idx" ON "cms"."_homepage_v" USING btree ("version__status");
  CREATE INDEX "_homepage_v_created_at_idx" ON "cms"."_homepage_v" USING btree ("created_at");
  CREATE INDEX "_homepage_v_updated_at_idx" ON "cms"."_homepage_v" USING btree ("updated_at");
  CREATE INDEX "_homepage_v_latest_idx" ON "cms"."_homepage_v" USING btree ("latest");
  CREATE INDEX "_homepage_v_texts_order_parent" ON "cms"."_homepage_v_texts" USING btree ("order","parent_id");
  CREATE INDEX "_homepage_v_rels_order_idx" ON "cms"."_homepage_v_rels" USING btree ("order");
  CREATE INDEX "_homepage_v_rels_parent_idx" ON "cms"."_homepage_v_rels" USING btree ("parent_id");
  CREATE INDEX "_homepage_v_rels_path_idx" ON "cms"."_homepage_v_rels" USING btree ("path");
  CREATE INDEX "_homepage_v_rels_articles_id_idx" ON "cms"."_homepage_v_rels" USING btree ("articles_id");
  CREATE INDEX "_homepage_v_rels_galleries_id_idx" ON "cms"."_homepage_v_rels" USING btree ("galleries_id");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "cms"."editors" CASCADE;
  DROP TABLE "cms"."media" CASCADE;
  DROP TABLE "cms"."redirects" CASCADE;
  DROP TABLE "cms"."service_pages_faqs" CASCADE;
  DROP TABLE "cms"."service_pages" CASCADE;
  DROP TABLE "cms"."_service_pages_v_version_faqs" CASCADE;
  DROP TABLE "cms"."_service_pages_v" CASCADE;
  DROP TABLE "cms"."cities" CASCADE;
  DROP TABLE "cms"."_cities_v" CASCADE;
  DROP TABLE "cms"."localities" CASCADE;
  DROP TABLE "cms"."localities_texts" CASCADE;
  DROP TABLE "cms"."_localities_v" CASCADE;
  DROP TABLE "cms"."_localities_v_texts" CASCADE;
  DROP TABLE "cms"."cost_guides_ranges" CASCADE;
  DROP TABLE "cms"."cost_guides" CASCADE;
  DROP TABLE "cms"."_cost_guides_v_version_ranges" CASCADE;
  DROP TABLE "cms"."_cost_guides_v" CASCADE;
  DROP TABLE "cms"."material_guides" CASCADE;
  DROP TABLE "cms"."material_guides_texts" CASCADE;
  DROP TABLE "cms"."_material_guides_v" CASCADE;
  DROP TABLE "cms"."_material_guides_v_texts" CASCADE;
  DROP TABLE "cms"."articles_rooms" CASCADE;
  DROP TABLE "cms"."articles_styles" CASCADE;
  DROP TABLE "cms"."articles" CASCADE;
  DROP TABLE "cms"."_articles_v_version_rooms" CASCADE;
  DROP TABLE "cms"."_articles_v_version_styles" CASCADE;
  DROP TABLE "cms"."_articles_v" CASCADE;
  DROP TABLE "cms"."galleries_images" CASCADE;
  DROP TABLE "cms"."galleries" CASCADE;
  DROP TABLE "cms"."galleries_texts" CASCADE;
  DROP TABLE "cms"."_galleries_v_version_images" CASCADE;
  DROP TABLE "cms"."_galleries_v" CASCADE;
  DROP TABLE "cms"."_galleries_v_texts" CASCADE;
  DROP TABLE "cms"."payload_kv" CASCADE;
  DROP TABLE "cms"."payload_locked_documents" CASCADE;
  DROP TABLE "cms"."payload_locked_documents_rels" CASCADE;
  DROP TABLE "cms"."payload_preferences" CASCADE;
  DROP TABLE "cms"."payload_preferences_rels" CASCADE;
  DROP TABLE "cms"."payload_migrations" CASCADE;
  DROP TABLE "cms"."homepage_featured_services" CASCADE;
  DROP TABLE "cms"."homepage" CASCADE;
  DROP TABLE "cms"."homepage_texts" CASCADE;
  DROP TABLE "cms"."homepage_rels" CASCADE;
  DROP TABLE "cms"."_homepage_v_version_featured_services" CASCADE;
  DROP TABLE "cms"."_homepage_v" CASCADE;
  DROP TABLE "cms"."_homepage_v_texts" CASCADE;
  DROP TABLE "cms"."_homepage_v_rels" CASCADE;
  DROP TYPE "cms"."enum_service_pages_status";
  DROP TYPE "cms"."enum__service_pages_v_version_status";
  DROP TYPE "cms"."enum_cities_status";
  DROP TYPE "cms"."enum__cities_v_version_status";
  DROP TYPE "cms"."enum_localities_status";
  DROP TYPE "cms"."enum__localities_v_version_status";
  DROP TYPE "cms"."enum_cost_guides_ranges_unit";
  DROP TYPE "cms"."enum_cost_guides_status";
  DROP TYPE "cms"."enum__cost_guides_v_version_ranges_unit";
  DROP TYPE "cms"."enum__cost_guides_v_version_status";
  DROP TYPE "cms"."enum_material_guides_status";
  DROP TYPE "cms"."enum__material_guides_v_version_status";
  DROP TYPE "cms"."enum_articles_rooms";
  DROP TYPE "cms"."enum_articles_styles";
  DROP TYPE "cms"."enum_articles_status";
  DROP TYPE "cms"."enum__articles_v_version_rooms";
  DROP TYPE "cms"."enum__articles_v_version_styles";
  DROP TYPE "cms"."enum__articles_v_version_status";
  DROP TYPE "cms"."enum_galleries_status";
  DROP TYPE "cms"."enum__galleries_v_version_status";
  DROP TYPE "cms"."enum_homepage_status";
  DROP TYPE "cms"."enum__homepage_v_version_status";`);
}
