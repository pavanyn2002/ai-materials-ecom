-- The credit book of supplier-funded buyer credit (docs/design/supplier-credit.md §12; TD-17's
-- statements). Written by drizzle-kit, chained on 0213's snapshot; the trigger and the backfill by
-- hand.
--
-- commerce_supplier_credit_movements: what a buying business owes a supplier on its credit
-- account, one dated, signed movement per change (an order drawn or given back, a payment recorded
-- or reversed), written in the change's own transaction; its sum per account is what is owed on
-- the account's orders less what is paid ahead (CB1). Kept as written (CB3). No personal data.
CREATE TABLE "commerce_supplier_credit_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"supplier_org_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"order_id" text,
	"payment_id" text,
	"ref" text NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_movements_ck" CHECK ("commerce_supplier_credit_movements"."kind" in ('drawn', 'given_back', 'paid', 'payment_reversed') and "commerce_supplier_credit_movements"."amount_paise" <> 0 and ("commerce_supplier_credit_movements"."kind" in ('drawn', 'payment_reversed')) = ("commerce_supplier_credit_movements"."amount_paise" > 0) and ("commerce_supplier_credit_movements"."kind" in ('drawn', 'given_back')) = ("commerce_supplier_credit_movements"."order_id" is not null) and ("commerce_supplier_credit_movements"."kind" in ('paid', 'payment_reversed')) = ("commerce_supplier_credit_movements"."payment_id" is not null) and char_length("commerce_supplier_credit_movements"."ref") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_movements" ADD CONSTRAINT "commerce_supplier_credit_movements_account_id_commerce_supplier_credit_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "commerce_supplier_credit_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_movements" ADD CONSTRAINT "commerce_supplier_credit_movements_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_movements" ADD CONSTRAINT "commerce_supplier_credit_movements_payment_id_commerce_supplier_credit_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "commerce_supplier_credit_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_credit_movements_fact_uq" ON "commerce_supplier_credit_movements" USING btree ("account_id","kind","ref");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_movements_account_idx" ON "commerce_supplier_credit_movements" USING btree ("account_id","occurred_at");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_movements_supplier_idx" ON "commerce_supplier_credit_movements" USING btree ("supplier_org_id","occurred_at");
--> statement-breakpoint
-- CB3: a movement is kept as written; nothing is updated or deleted (a truncate in tests is not a
-- delete).
CREATE FUNCTION commerce_supplier_credit_movements_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a credit book movement is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_supplier_credit_movements_kept BEFORE UPDATE OR DELETE ON commerce_supplier_credit_movements
  FOR EACH ROW EXECUTE FUNCTION commerce_supplier_credit_movements_kept();
--> statement-breakpoint
-- The backfill (§12, "Data"): the book of every account already open, so that CB1 holds from the
-- first deployment. Each entry drawn when it was created and its reversed amount given back on its
-- last change (the day of an older reversal is approximate); each payment paid at the start of the
-- IST day it was received, and reversed when it was.
INSERT INTO commerce_supplier_credit_movements (id, account_id, supplier_org_id, buyer_org_id, kind, amount_paise, occurred_at, order_id, payment_id, ref, posted_at)
SELECT 'ccm_' || upper(substr(md5('drawn:' || e.id), 1, 26)), e.account_id, a.supplier_org_id, a.buyer_org_id, 'drawn', e.amount_paise, e.created_at, e.order_id, NULL, e.id, now()
FROM commerce_supplier_credit_entries e JOIN commerce_supplier_credit_accounts a ON a.id = e.account_id;
--> statement-breakpoint
INSERT INTO commerce_supplier_credit_movements (id, account_id, supplier_org_id, buyer_org_id, kind, amount_paise, occurred_at, order_id, payment_id, ref, posted_at)
SELECT 'ccm_' || upper(substr(md5('given_back:' || e.id), 1, 26)), e.account_id, a.supplier_org_id, a.buyer_org_id, 'given_back', -e.reversed_paise, e.updated_at, e.order_id, NULL, e.id || ':backfill', now()
FROM commerce_supplier_credit_entries e JOIN commerce_supplier_credit_accounts a ON a.id = e.account_id
WHERE e.reversed_paise > 0;
--> statement-breakpoint
INSERT INTO commerce_supplier_credit_movements (id, account_id, supplier_org_id, buyer_org_id, kind, amount_paise, occurred_at, order_id, payment_id, ref, posted_at)
SELECT 'ccm_' || upper(substr(md5('paid:' || p.id), 1, 26)), p.account_id, a.supplier_org_id, a.buyer_org_id, 'paid', -p.amount_paise, (p.received_on::timestamp AT TIME ZONE 'Asia/Kolkata'), NULL, p.id, p.id, now()
FROM commerce_supplier_credit_payments p JOIN commerce_supplier_credit_accounts a ON a.id = p.account_id;
--> statement-breakpoint
INSERT INTO commerce_supplier_credit_movements (id, account_id, supplier_org_id, buyer_org_id, kind, amount_paise, occurred_at, order_id, payment_id, ref, posted_at)
SELECT 'ccm_' || upper(substr(md5('payment_reversed:' || p.id), 1, 26)), p.account_id, a.supplier_org_id, a.buyer_org_id, 'payment_reversed', p.amount_paise, p.reversed_at, NULL, p.id, p.id, now()
FROM commerce_supplier_credit_payments p JOIN commerce_supplier_credit_accounts a ON a.id = p.account_id
WHERE p.status = 'reversed';
