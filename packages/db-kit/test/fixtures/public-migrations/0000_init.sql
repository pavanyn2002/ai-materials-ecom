CREATE TABLE "a" ("id" text PRIMARY KEY NOT NULL, "b" text REFERENCES "public"."things"("id"));
