CREATE TABLE "pos_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"location_id" text NOT NULL,
	"device_id" text NOT NULL,
	"block_id" text NOT NULL,
	"number" text NOT NULL,
	"financial_year" text NOT NULL,
	"seq" integer NOT NULL,
	"client_id" text NOT NULL,
	"billed_at" timestamp with time zone NOT NULL,
	"billed_by" text NOT NULL,
	"customer_name" text,
	"customer_phone" text,
	"customer_gstin" text,
	"customer_legal_name" text,
	"place_of_supply" text NOT NULL,
	"lines" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"tenders" jsonb NOT NULL,
	"credit_paise" bigint NOT NULL,
	"credit_outstanding_paise" bigint NOT NULL,
	"credit_status" text NOT NULL,
	"credit_settled_at" timestamp with time zone,
	"credit_settled_by" text,
	"credit_settled_method" text,
	"credit_settled_reference" text,
	"credit_settled_paise" bigint,
	"return_status" text NOT NULL,
	"flags" text[] DEFAULT '{}' NOT NULL,
	"synced_by" text NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pos_bills_ck" CHECK (jsonb_typeof("pos_bills"."lines") = 'array' and jsonb_array_length("pos_bills"."lines") between 1 and 100 and jsonb_typeof("pos_bills"."tenders") = 'array' and jsonb_array_length("pos_bills"."tenders") between 1 and 4 and "pos_bills"."taxable_paise" > 0 and "pos_bills"."cgst_paise" >= 0 and "pos_bills"."sgst_paise" >= 0 and "pos_bills"."total_paise" = "pos_bills"."taxable_paise" + "pos_bills"."cgst_paise" + "pos_bills"."sgst_paise" and "pos_bills"."credit_paise" between 0 and "pos_bills"."total_paise" and "pos_bills"."credit_outstanding_paise" between 0 and "pos_bills"."credit_paise" and "pos_bills"."credit_status" in ('none', 'open', 'settled') and ("pos_bills"."credit_status" = 'none') = ("pos_bills"."credit_paise" = 0) and ("pos_bills"."credit_status" = 'open') = ("pos_bills"."credit_outstanding_paise" > 0) and "pos_bills"."return_status" in ('none', 'part', 'full') and ("pos_bills"."customer_gstin" is null) = ("pos_bills"."customer_legal_name" is null) and ("pos_bills"."credit_paise" = 0 or ("pos_bills"."customer_name" is not null and "pos_bills"."customer_phone" is not null)) and "pos_bills"."seq" between 1 and 999999)
);
--> statement-breakpoint
CREATE TABLE "pos_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"location_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"registered_by" text NOT NULL,
	"retired_by" text,
	"retired_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pos_devices_ck" CHECK ("pos_devices"."status" in ('active', 'retired') and char_length("pos_devices"."name") between 1 and 60 and ("pos_devices"."status" = 'retired') = ("pos_devices"."retired_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "pos_number_blocks" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"device_id" text NOT NULL,
	"financial_year" text NOT NULL,
	"prefix" text NOT NULL,
	"first_number" integer NOT NULL,
	"last_number" integer NOT NULL,
	"status" text NOT NULL,
	"voided_from" integer,
	"closed_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "pos_number_blocks_ck" CHECK ("pos_number_blocks"."status" in ('open', 'closed') and "pos_number_blocks"."first_number" between 1 and "pos_number_blocks"."last_number" and "pos_number_blocks"."last_number" <= 999999 and ("pos_number_blocks"."status" = 'closed') = ("pos_number_blocks"."closed_at" is not null) and ("pos_number_blocks"."status" = 'closed') = ("pos_number_blocks"."closed_reason" is not null) and ("pos_number_blocks"."closed_reason" is null or "pos_number_blocks"."closed_reason" in ('used', 'retired', 'closed')) and ("pos_number_blocks"."voided_from" is null or ("pos_number_blocks"."status" = 'closed' and "pos_number_blocks"."voided_from" between "pos_number_blocks"."first_number" and "pos_number_blocks"."last_number")))
);
--> statement-breakpoint
CREATE TABLE "pos_returns" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"bill_id" text NOT NULL,
	"number" text NOT NULL,
	"financial_year" text NOT NULL,
	"prefix" text NOT NULL,
	"seq" integer NOT NULL,
	"client_id" text NOT NULL,
	"lines" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"refund_method" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pos_returns_ck" CHECK (jsonb_typeof("pos_returns"."lines") = 'array' and jsonb_array_length("pos_returns"."lines") >= 1 and "pos_returns"."total_paise" > 0 and "pos_returns"."total_paise" = "pos_returns"."taxable_paise" + "pos_returns"."cgst_paise" + "pos_returns"."sgst_paise" and "pos_returns"."cgst_paise" >= 0 and "pos_returns"."sgst_paise" >= 0 and "pos_returns"."refund_method" in ('cash', 'upi', 'card', 'credit') and char_length("pos_returns"."reason") between 3 and 200)
);
--> statement-breakpoint
CREATE TABLE "pos_series" (
	"seller_org_id" text NOT NULL,
	"financial_year" text NOT NULL,
	"prefix" text NOT NULL,
	"kind" text NOT NULL,
	"next_number" integer NOT NULL,
	CONSTRAINT "pos_series_seller_org_id_financial_year_prefix_kind_pk" PRIMARY KEY("seller_org_id","financial_year","prefix","kind"),
	CONSTRAINT "pos_series_ck" CHECK ("pos_series"."kind" in ('bill', 'credit_note') and "pos_series"."next_number" between 1 and 1000000)
);
--> statement-breakpoint
CREATE TABLE "pos_settings" (
	"seller_org_id" text PRIMARY KEY NOT NULL,
	"prefix" text NOT NULL,
	"upi_id" text,
	"upi_name" text,
	"block_size" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pos_settings_ck" CHECK ("pos_settings"."prefix" ~ '^[A-Z][A-Z0-9]{0,2}$' and "pos_settings"."block_size" between 10 and 500 and ("pos_settings"."upi_id" is null or "pos_settings"."upi_id" ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$') and ("pos_settings"."upi_id" is null) = ("pos_settings"."upi_name" is null))
);
--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" DROP CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD COLUMN "ref" text;--> statement-breakpoint
ALTER TABLE "pos_bills" ADD CONSTRAINT "pos_bills_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "pos_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_bills" ADD CONSTRAINT "pos_bills_block_id_pos_number_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "pos_number_blocks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_number_blocks" ADD CONSTRAINT "pos_number_blocks_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "pos_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_returns" ADD CONSTRAINT "pos_returns_bill_id_pos_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "pos_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_bills_number_uq" ON "pos_bills" USING btree ("seller_org_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_bills_client_uq" ON "pos_bills" USING btree ("device_id","client_id");--> statement-breakpoint
CREATE INDEX "pos_bills_billed_idx" ON "pos_bills" USING btree ("seller_org_id","billed_at");--> statement-breakpoint
CREATE INDEX "pos_bills_credit_idx" ON "pos_bills" USING btree ("seller_org_id","credit_status");--> statement-breakpoint
CREATE INDEX "pos_bills_block_idx" ON "pos_bills" USING btree ("block_id","seq");--> statement-breakpoint
CREATE INDEX "pos_devices_seller_idx" ON "pos_devices" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_number_blocks_uq" ON "pos_number_blocks" USING btree ("seller_org_id","financial_year","prefix","first_number");--> statement-breakpoint
CREATE INDEX "pos_number_blocks_device_idx" ON "pos_number_blocks" USING btree ("device_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_returns_number_uq" ON "pos_returns" USING btree ("seller_org_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_returns_client_uq" ON "pos_returns" USING btree ("bill_id","client_id");--> statement-breakpoint
CREATE INDEX "pos_returns_created_idx" ON "pos_returns" USING btree ("seller_org_id","created_at");--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_ck" CHECK ("commerce_stock_movements"."kind" in ('set', 'reserved', 'released', 'sold', 'restocked') and "commerce_stock_movements"."source" in ('sync', 'edit', 'checkout', 'expiry', 'cancellation', 'pos', 'pos_return') and "commerce_stock_movements"."on_hand_after" >= 0 and "commerce_stock_movements"."reserved_after" >= 0 and ("commerce_stock_movements"."source" not in ('pos', 'pos_return') or "commerce_stock_movements"."ref" is not null));--> statement-breakpoint
-- Counter bills are kept as issued (seller-pos.md P10): only their return status and the credit
-- book's settlement change; nothing is deleted.
CREATE FUNCTION pos_bills_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['return_status', 'credit_outstanding_paise', 'credit_status', 'credit_settled_at', 'credit_settled_by', 'credit_settled_method', 'credit_settled_reference', 'credit_settled_paise', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) THEN
    RAISE EXCEPTION 'counter bills are kept as issued (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pos_bills_kept BEFORE UPDATE OR DELETE ON pos_bills
  FOR EACH ROW EXECUTE FUNCTION pos_bills_kept();
--> statement-breakpoint
-- A credit note is kept as issued (P8, P10).
CREATE FUNCTION pos_returns_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'credit notes are kept as issued (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pos_returns_kept BEFORE UPDATE OR DELETE ON pos_returns
  FOR EACH ROW EXECUTE FUNCTION pos_returns_kept();
--> statement-breakpoint
-- A number block's range and owner never change, and no block is deleted (P2): only closing it.
CREATE FUNCTION pos_number_blocks_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'voided_from', 'closed_reason', 'closed_at'];
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) OR OLD.status = 'closed' THEN
    RAISE EXCEPTION 'number blocks keep their range (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pos_number_blocks_kept BEFORE UPDATE OR DELETE ON pos_number_blocks
  FOR EACH ROW EXECUTE FUNCTION pos_number_blocks_kept();
