-- Withholding heads (docs/design/adaptability.md §4.3, R3-17): a payee's financial year by head,
-- beside party_fy_totals (whose tds_paise and tcs_paise stay, and equal ECOM_TDS and GST_TCS).
-- Derived from every release's breakdown as stored: a breakdown sent before heads is ECOM_TDS
-- (every release) and GST_TCS (registered payees) from its old fields; one sent with heads is its
-- `withholdings`. The year is the release's, in IST, as Payments counts it (breakdown.ts).
-- withholding_totals_of(year) computes a year's rows (every year's for NULL): the backfill below
-- inserts them, and the same function recomputes a year whenever it is run again (a release an
-- older instance posted between this migration and the cutover adds to party_fy_totals only;
-- releases/withholding-totals.ts), so the totals are always re-derivable.
CREATE TABLE "withholding_totals" (
	"payee_ref" text NOT NULL,
	"financial_year" text NOT NULL,
	"head" text NOT NULL,
	"gross_paise" bigint NOT NULL,
	"base_paise" bigint NOT NULL,
	"withheld_paise" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "withholding_totals_payee_ref_financial_year_head_pk" PRIMARY KEY("payee_ref","financial_year","head"),
	CONSTRAINT "withholding_totals_ck" CHECK ("withholding_totals"."gross_paise" >= 0 and "withholding_totals"."base_paise" >= 0 and "withholding_totals"."withheld_paise" >= 0 and "withholding_totals"."head" ~ '^[A-Z][A-Z0-9_]{1,39}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_breaks_held_head_uq" ON "reconciliation_breaks" USING btree ("hold_id","kind") WHERE "reconciliation_breaks"."status" = 'open' and "reconciliation_breaks"."kind" = 'WITHHOLDING_HEAD_UNKNOWN';
--> statement-breakpoint
-- One financial year's rows by payee and head from the stored breakdowns; every year's for NULL.
CREATE FUNCTION withholding_totals_of(p_financial_year text) RETURNS SETOF withholding_totals
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
SELECT payee_ref, financial_year, head, sum(gross)::bigint, sum(base)::bigint, sum(withheld)::bigint, now()
FROM (
  -- Before heads: 194-O on every release, its base the supply's taxable value.
  SELECT rb.payee_ref,
    fy.financial_year,
    'ECOM_TDS' AS head,
    coalesce((rb.lines->>'supplyPaise')::bigint, 0) AS gross,
    coalesce((rb.lines->>'supplyTaxablePaise')::bigint,
      CASE WHEN rb.lines->>'gstClassification' = 'unregistered'
        THEN coalesce((rb.lines->>'supplyPaise')::bigint, 0) ELSE 0 END) AS base,
    coalesce((rb.lines->>'tdsPaise')::bigint, 0) AS withheld
  FROM release_breakdowns rb
  CROSS JOIN LATERAL (
    SELECT (y.start || '-' || lpad(((y.start + 1) % 100)::text, 2, '0')) AS financial_year
    FROM (SELECT (extract(year FROM rb.created_at AT TIME ZONE 'Asia/Kolkata')::int
      - CASE WHEN extract(month FROM rb.created_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END) AS start) y
  ) fy
  WHERE NOT (rb.lines ? 'withholdings')
  UNION ALL
  -- Before heads: s.52 TCS on a registered payee's release, CGST + SGST or IGST.
  SELECT rb.payee_ref,
    fy.financial_year,
    'GST_TCS' AS head,
    coalesce((rb.lines->>'supplyPaise')::bigint, 0) AS gross,
    coalesce((rb.lines->>'supplyTaxablePaise')::bigint, 0) AS base,
    coalesce((rb.lines->>'tcsCgstPaise')::bigint, 0) + coalesce((rb.lines->>'tcsSgstPaise')::bigint, 0)
      + coalesce((rb.lines->>'tcsIgstPaise')::bigint, 0) AS withheld
  FROM release_breakdowns rb
  CROSS JOIN LATERAL (
    SELECT (y.start || '-' || lpad(((y.start + 1) % 100)::text, 2, '0')) AS financial_year
    FROM (SELECT (extract(year FROM rb.created_at AT TIME ZONE 'Asia/Kolkata')::int
      - CASE WHEN extract(month FROM rb.created_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END) AS start) y
  ) fy
  WHERE NOT (rb.lines ? 'withholdings') AND rb.lines->>'gstClassification' = 'registered'
  UNION ALL
  -- With heads: each head the breakdown carried (its `withholdings`, stored as JSON text).
  SELECT rb.payee_ref,
    fy.financial_year,
    w.value->>'head' AS head,
    coalesce((rb.lines->>'supplyPaise')::bigint, 0) AS gross,
    coalesce((w.value->>'basePaise')::bigint, 0) AS base,
    coalesce((w.value->>'amountPaise')::bigint, 0) AS withheld
  FROM release_breakdowns rb
  CROSS JOIN LATERAL jsonb_array_elements((rb.lines->>'withholdings')::jsonb) AS w(value)
  CROSS JOIN LATERAL (
    SELECT (y.start || '-' || lpad(((y.start + 1) % 100)::text, 2, '0')) AS financial_year
    FROM (SELECT (extract(year FROM rb.created_at AT TIME ZONE 'Asia/Kolkata')::int
      - CASE WHEN extract(month FROM rb.created_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END) AS start) y
  ) fy
  WHERE rb.lines ? 'withholdings'
) AS releases
WHERE p_financial_year IS NULL OR financial_year = p_financial_year
GROUP BY payee_ref, financial_year, head
$$;
--> statement-breakpoint
INSERT INTO "withholding_totals" SELECT * FROM withholding_totals_of(NULL);
