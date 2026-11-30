import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres';

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "cms"."enum_courses_status" AS ENUM('draft', 'published');
  CREATE TYPE "cms"."enum__courses_v_version_status" AS ENUM('draft', 'published');
  CREATE TABLE "cms"."courses_lessons" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"body" varchar
  );
  
  CREATE TABLE "cms"."courses_questions_options" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"text" varchar,
  	"correct" boolean DEFAULT false
  );
  
  CREATE TABLE "cms"."courses_questions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"prompt" varchar
  );
  
  CREATE TABLE "cms"."courses" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"slug" varchar,
  	"summary" varchar,
  	"trade" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "cms"."enum_courses_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "cms"."_courses_v_version_lessons" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar,
  	"body" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_courses_v_version_questions_options" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"text" varchar,
  	"correct" boolean DEFAULT false,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_courses_v_version_questions" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"prompt" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "cms"."_courses_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_summary" varchar,
  	"version_trade" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "cms"."enum__courses_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD COLUMN "courses_id" integer;
  ALTER TABLE "cms"."courses_lessons" ADD CONSTRAINT "courses_lessons_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."courses"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."courses_questions_options" ADD CONSTRAINT "courses_questions_options_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."courses_questions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."courses_questions" ADD CONSTRAINT "courses_questions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."courses"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_courses_v_version_lessons" ADD CONSTRAINT "_courses_v_version_lessons_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_courses_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_courses_v_version_questions_options" ADD CONSTRAINT "_courses_v_version_questions_options_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_courses_v_version_questions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_courses_v_version_questions" ADD CONSTRAINT "_courses_v_version_questions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "cms"."_courses_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "cms"."_courses_v" ADD CONSTRAINT "_courses_v_parent_id_courses_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cms"."courses"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "courses_lessons_order_idx" ON "cms"."courses_lessons" USING btree ("_order");
  CREATE INDEX "courses_lessons_parent_id_idx" ON "cms"."courses_lessons" USING btree ("_parent_id");
  CREATE INDEX "courses_questions_options_order_idx" ON "cms"."courses_questions_options" USING btree ("_order");
  CREATE INDEX "courses_questions_options_parent_id_idx" ON "cms"."courses_questions_options" USING btree ("_parent_id");
  CREATE INDEX "courses_questions_order_idx" ON "cms"."courses_questions" USING btree ("_order");
  CREATE INDEX "courses_questions_parent_id_idx" ON "cms"."courses_questions" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "courses_slug_idx" ON "cms"."courses" USING btree ("slug");
  CREATE INDEX "courses_updated_at_idx" ON "cms"."courses" USING btree ("updated_at");
  CREATE INDEX "courses_created_at_idx" ON "cms"."courses" USING btree ("created_at");
  CREATE INDEX "courses__status_idx" ON "cms"."courses" USING btree ("_status");
  CREATE INDEX "_courses_v_version_lessons_order_idx" ON "cms"."_courses_v_version_lessons" USING btree ("_order");
  CREATE INDEX "_courses_v_version_lessons_parent_id_idx" ON "cms"."_courses_v_version_lessons" USING btree ("_parent_id");
  CREATE INDEX "_courses_v_version_questions_options_order_idx" ON "cms"."_courses_v_version_questions_options" USING btree ("_order");
  CREATE INDEX "_courses_v_version_questions_options_parent_id_idx" ON "cms"."_courses_v_version_questions_options" USING btree ("_parent_id");
  CREATE INDEX "_courses_v_version_questions_order_idx" ON "cms"."_courses_v_version_questions" USING btree ("_order");
  CREATE INDEX "_courses_v_version_questions_parent_id_idx" ON "cms"."_courses_v_version_questions" USING btree ("_parent_id");
  CREATE INDEX "_courses_v_parent_idx" ON "cms"."_courses_v" USING btree ("parent_id");
  CREATE INDEX "_courses_v_version_version_slug_idx" ON "cms"."_courses_v" USING btree ("version_slug");
  CREATE INDEX "_courses_v_version_version_updated_at_idx" ON "cms"."_courses_v" USING btree ("version_updated_at");
  CREATE INDEX "_courses_v_version_version_created_at_idx" ON "cms"."_courses_v" USING btree ("version_created_at");
  CREATE INDEX "_courses_v_version_version__status_idx" ON "cms"."_courses_v" USING btree ("version__status");
  CREATE INDEX "_courses_v_created_at_idx" ON "cms"."_courses_v" USING btree ("created_at");
  CREATE INDEX "_courses_v_updated_at_idx" ON "cms"."_courses_v" USING btree ("updated_at");
  CREATE INDEX "_courses_v_latest_idx" ON "cms"."_courses_v" USING btree ("latest");
  ALTER TABLE "cms"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_courses_fk" FOREIGN KEY ("courses_id") REFERENCES "cms"."courses"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_courses_id_idx" ON "cms"."payload_locked_documents_rels" USING btree ("courses_id");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "cms"."courses_lessons" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."courses_questions_options" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."courses_questions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."courses" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."_courses_v_version_lessons" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."_courses_v_version_questions_options" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."_courses_v_version_questions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "cms"."_courses_v" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "cms"."courses_lessons" CASCADE;
  DROP TABLE "cms"."courses_questions_options" CASCADE;
  DROP TABLE "cms"."courses_questions" CASCADE;
  DROP TABLE "cms"."courses" CASCADE;
  DROP TABLE "cms"."_courses_v_version_lessons" CASCADE;
  DROP TABLE "cms"."_courses_v_version_questions_options" CASCADE;
  DROP TABLE "cms"."_courses_v_version_questions" CASCADE;
  DROP TABLE "cms"."_courses_v" CASCADE;
  ALTER TABLE "cms"."payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_courses_fk";
  
  DROP INDEX "cms"."payload_locked_documents_rels_courses_id_idx";
  ALTER TABLE "cms"."payload_locked_documents_rels" DROP COLUMN "courses_id";
  DROP TYPE "cms"."enum_courses_status";
  DROP TYPE "cms"."enum__courses_v_version_status";`);
}
