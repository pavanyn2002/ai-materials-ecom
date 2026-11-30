-- RFQs from a BOQ, compared row by row (docs/design/rfqs.md §10; purchasing.md P1, P2; plan
-- TD-03, the TD-01 audit §2.2 item 4). Written by hand, as drizzle-kit would write it; its snapshot
-- follows 0172's.
--
-- commerce_rfqs gains buyer_org_id (the business that owns an RFQ made from its BOQ; null for a
-- person's, whose customer_id owns it), procurement_context_id (the business's site, from its BOQ;
-- only a business's RFQ has one) and boq_id (the BOQ it was made from; set null if a person's BOQ
-- is erased). Every existing RFQ stays personal and typed in: the three columns are null on it.
--
-- commerce_rfq_line_sources: the BOQ rows each RFQ line asks for (the shape of commerce_cart_sources,
-- boq.md B8), frozen into the order lines when the line is ordered. A row is on a line of one RFQ
-- once; it goes with its BOQ when a person's BOQ is erased.
--
-- No setting or config row: TD-03 limits nothing by category, so purchasing.md P4's pilot
-- categories wait for the first feature that does.
CREATE TABLE "commerce_rfq_line_sources" (
	"rfq_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "commerce_rfq_line_sources_rfq_id_boq_id_row_no_pk" PRIMARY KEY("rfq_id","boq_id","row_no"),
	CONSTRAINT "commerce_rfq_line_sources_ck" CHECK ("commerce_rfq_line_sources"."row_no" between 1 and 1000 and "commerce_rfq_line_sources"."quantity" between 1 and 10000000)
);
--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD COLUMN "buyer_org_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD COLUMN "procurement_context_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD COLUMN "boq_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfq_line_sources" ADD CONSTRAINT "commerce_rfq_line_sources_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_rfq_line_sources" ADD CONSTRAINT "commerce_rfq_line_sources_line_fk" FOREIGN KEY ("rfq_id","line_no") REFERENCES "commerce_rfq_lines"("rfq_id","line_no") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_rfq_line_sources_row_idx" ON "commerce_rfq_line_sources" USING btree ("boq_id","row_no");--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD CONSTRAINT "commerce_rfqs_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD CONSTRAINT "commerce_rfqs_boq_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_rfqs_org_idx" ON "commerce_rfqs" USING btree ("buyer_org_id","created_at") WHERE "commerce_rfqs"."buyer_org_id" is not null;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" DROP CONSTRAINT "commerce_rfqs_ck";--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD CONSTRAINT "commerce_rfqs_ck" CHECK ("commerce_rfqs"."status" in ('open', 'ordering', 'ordered', 'cancelled', 'expired') and "commerce_rfqs"."pincode" ~ '^[1-9][0-9]{5}$' and ("commerce_rfqs"."status" not in ('ordering', 'ordered') or "commerce_rfqs"."checkout_id" is not null) and ("commerce_rfqs"."procurement_context_id" is null or "commerce_rfqs"."buyer_org_id" is not null));
