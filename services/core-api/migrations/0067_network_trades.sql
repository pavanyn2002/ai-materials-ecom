CREATE TABLE "network_trades" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"house_keeping" boolean DEFAULT false NOT NULL,
	"classified_note" text,
	"status" text DEFAULT 'active' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_trades_ck" CHECK ("network_trades"."code" ~ '^[a-z][a-z0-9_]{1,39}$' and "network_trades"."status" in ('active', 'archived') and char_length("network_trades"."name") between 2 and 60 and ("network_trades"."description" is null or char_length("network_trades"."description") <= 300))
);
--> statement-breakpoint
CREATE INDEX "network_trades_order_idx" ON "network_trades" USING btree ("status","position");--> statement-breakpoint
-- The 14 trades R1 shipped with, with R1's house-keeping reading (services-and-pages.md, D38).
INSERT INTO "network_trades" ("code", "name", "house_keeping", "classified_note", "position", "created_by", "created_at", "updated_at") VALUES
  ('plumbing', 'Plumbing', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 10, 'system', now(), now()),
  ('electrical', 'Electrical', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 20, 'system', now(), now()),
  ('carpentry', 'Carpentry', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 30, 'system', now(), now()),
  ('painting', 'Painting', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 40, 'system', now(), now()),
  ('tiling', 'Tiling', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 50, 'system', now(), now()),
  ('false_ceiling', 'False ceiling', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 60, 'system', now(), now()),
  ('waterproofing', 'Waterproofing', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 70, 'system', now(), now()),
  ('fitting', 'Fitting and fixing', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 80, 'system', now(), now()),
  ('appliance_repair', 'Appliance repair', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 90, 'system', now(), now()),
  ('cleaning', 'Cleaning', true, 'Compliance note §5.3, as R1 read CGST s.9(5).', 100, 'system', now(), now()),
  ('civil', 'Civil work', false, 'Compliance note §5.3, as R1 read CGST s.9(5).', 110, 'system', now(), now()),
  ('interiors', 'Interiors', false, 'Compliance note §5.3, as R1 read CGST s.9(5).', 120, 'system', now(), now()),
  ('fabrication', 'Fabrication', false, 'Compliance note §5.3, as R1 read CGST s.9(5).', 130, 'system', now(), now()),
  ('pest_control', 'Pest control', false, 'Compliance note §5.3, as R1 read CGST s.9(5).', 140, 'system', now(), now());
