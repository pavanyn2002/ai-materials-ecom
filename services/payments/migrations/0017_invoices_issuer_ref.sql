ALTER TABLE "invoices" ADD COLUMN "issuer_ref" text;--> statement-breakpoint
CREATE INDEX "invoices_issuer_ref_idx" ON "invoices" USING btree ("issuer_ref","issued_at");--> statement-breakpoint
-- Supplier invoices already issued: the payee their hold was released to, else the payee its
-- scheduled release names, else the one party that holds the GSTIN. Credit notes follow the
-- invoice they credit. A supply whose GSTIN two parties share and that has no release stays null.
-- `issuer_ref` is not part of the document as issued (I2 keeps its contents), so the guard is
-- lifted for this backfill alone, inside the migration's transaction, and restored after it.
ALTER TABLE "invoices" DISABLE TRIGGER "invoices_immutable";--> statement-breakpoint
UPDATE "invoices" i SET "issuer_ref" = rb."payee_ref"
  FROM "release_breakdowns" rb
  WHERE i."kind" = 'supply' AND i."issuer_ref" IS NULL AND rb."hold_id" = i."hold_id";--> statement-breakpoint
UPDATE "invoices" i SET "issuer_ref" = h."scheduled_breakdown"->>'payeeRef'
  FROM "holds" h
  WHERE i."kind" = 'supply' AND i."issuer_ref" IS NULL AND h."id" = i."hold_id"
    AND h."scheduled_breakdown" ? 'payeeRef';--> statement-breakpoint
UPDATE "invoices" i SET "issuer_ref" = s."party_ref"
  FROM (
    SELECT "gstin", min("party_ref") AS "party_ref" FROM "sub_merchants"
    WHERE "gstin" IS NOT NULL GROUP BY "gstin" HAVING count(DISTINCT "party_ref") = 1
  ) s
  WHERE i."kind" = 'supply' AND i."issuer_ref" IS NULL AND s."gstin" = i."issuer_gstin";--> statement-breakpoint
UPDATE "invoices" i SET "issuer_ref" = o."issuer_ref"
  FROM "invoices" o
  WHERE i."kind" = 'credit_note' AND i."issuer_ref" IS NULL AND o."id" = i."original_invoice_id";--> statement-breakpoint
ALTER TABLE "invoices" ENABLE TRIGGER "invoices_immutable";
