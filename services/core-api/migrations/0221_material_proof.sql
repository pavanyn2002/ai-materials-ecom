CREATE TABLE "commerce_certificate_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"certificate_id" text NOT NULL,
	"order_id" text NOT NULL,
	"outcome" text NOT NULL,
	"batch_seen" text,
	"document_seen" boolean NOT NULL,
	"marking_seen" boolean NOT NULL,
	"note" text,
	"checker_kind" text NOT NULL,
	"checker_org_id" text,
	"checked_by" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "commerce_certificate_checks_ck" CHECK ("commerce_certificate_checks"."outcome" in ('matches', 'mismatch')
        and ("commerce_certificate_checks"."checker_kind" = 'customer') = ("commerce_certificate_checks"."checker_org_id" is null)
        and "commerce_certificate_checks"."checker_kind" in ('customer', 'business')
        and ("commerce_certificate_checks"."batch_seen" is null or char_length("commerce_certificate_checks"."batch_seen") between 1 and 60)
        and ("commerce_certificate_checks"."note" is null or char_length("commerce_certificate_checks"."note") between 1 and 500)
        and ("commerce_certificate_checks"."outcome" = 'matches' or "commerce_certificate_checks"."note" is not null))
);
--> statement-breakpoint
CREATE TABLE "commerce_material_certificates" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"line_nos" integer[] NOT NULL,
	"kind" text NOT NULL,
	"issuer" text NOT NULL,
	"number" text NOT NULL,
	"batch" text NOT NULL,
	"issued_on" date,
	"file_id" text NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"withdraw_reason" text,
	CONSTRAINT "commerce_material_certificates_ck" CHECK ("commerce_material_certificates"."kind" in ('mill_test', 'cement_test', 'lab_report', 'bis_licence', 'maker_certificate')
        and cardinality("commerce_material_certificates"."line_nos") between 1 and 100
        and char_length("commerce_material_certificates"."issuer") between 2 and 120
        and char_length("commerce_material_certificates"."number") between 1 and 60
        and char_length("commerce_material_certificates"."batch") between 1 and 60
        and (("commerce_material_certificates"."withdrawn_at" is null) = ("commerce_material_certificates"."withdrawn_by" is null)
          and ("commerce_material_certificates"."withdrawn_at" is null) = ("commerce_material_certificates"."withdraw_reason" is null)))
);
--> statement-breakpoint
ALTER TABLE "commerce_certificate_checks" ADD CONSTRAINT "commerce_certificate_checks_certificate_id_commerce_material_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "commerce_material_certificates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_certificate_checks_certificate_idx" ON "commerce_certificate_checks" USING btree ("certificate_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_certificate_checks_key_uq" ON "commerce_certificate_checks" USING btree ("checked_by","request_key");--> statement-breakpoint
CREATE INDEX "commerce_material_certificates_order_idx" ON "commerce_material_certificates" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_material_certificates_file_uq" ON "commerce_material_certificates" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_material_certificates_key_uq" ON "commerce_material_certificates" USING btree ("seller_org_id","request_key");--> statement-breakpoint
-- A buyer's checks of a certificate are kept as written (material-proof.md P5; 0180's pattern).
CREATE FUNCTION commerce_certificate_checks_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'certificate checks are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_certificate_checks_kept BEFORE UPDATE OR DELETE ON commerce_certificate_checks
  FOR EACH ROW EXECUTE FUNCTION commerce_certificate_checks_kept();
