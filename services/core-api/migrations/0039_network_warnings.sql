CREATE TABLE "network_warnings" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"reason" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_warnings_ck" CHECK ("network_warnings"."reason" in ('quality', 'conduct', 'delay', 'documents', 'other') and char_length("network_warnings"."note") between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "network_warnings" ADD CONSTRAINT "network_warnings_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "network_warnings_org_idx" ON "network_warnings" USING btree ("org_id","created_at");