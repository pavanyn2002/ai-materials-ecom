-- Tax and money as settings (docs/design/configuration.md §10 S2, C6, C10; R2-73). A statutory key
-- has no silent default: each is seeded here as an active row with the value the code had, made and
-- activated by `system`, cited, in force from the GST appointed day so every document the platform
-- has made is covered. Finance changes them as dated, two-person rows; the first rule pack (S5)
-- carries the gazette-checked values after the CA's review (R2-71).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000R273001', 'tax.gst.allowed_rates_bps', 'default', '[0, 500, 1200, 1800, 2800]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): the slabs as coded, CGST Act s.9(1) and Notification 1/2017-Central Tax (Rate). The 22-09-2025 rates (0.25%, 3%, 5%, 18%, 40%) come with the first rule pack.',
    'Was routes.ts GST_SLABS.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273002', 'tax.gst.fees_rate_bps', 'default', '1800',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): 18% on support services (SAC heading 9985), Notification 11/2017-Central Tax (Rate).',
    'Was compute.ts GST_ON_FEES_BPS.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273003', 'tax.tds.ecommerce.rate_bps', 'default', '10',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): Income-tax Act 1961 s.194-O(1), 0.1% from 01-10-2024 (Finance (No. 2) Act 2024).',
    'Was compute.ts TDS_194O_BPS.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273004', 'tax.tds.ecommerce.no_pan_rate_bps', 'default', '500',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): Income-tax Act 1961 s.206AA(1A), 5% for s.194-O without PAN.',
    'Was compute.ts TDS_194O_NO_PAN_BPS.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273005', 'tax.tds.ecommerce.exemption_ceiling_paise', 'default', '50000000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): Income-tax Act 1961 s.194-O(4), ₹5,00,000 a financial year for individuals and HUFs with PAN.',
    'Was compute.ts TDS_EXEMPTION_CEILING_PAISE and Payments breakdown.ts.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273006', 'tax.tds.ecommerce.section_label', 'default', '"194-O"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): Income-tax Act 1961 s.194-O. The Income-tax Act 2025 numbering comes with the first rule pack.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273007', 'tax.gst_tcs.rate_bps', 'default', '50',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): CGST Act s.52(1), 0.5% (CGST 0.25% + SGST 0.25%, or IGST 0.5%) from 10-07-2024.',
    'Was compute.ts TCS_BPS.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273008', 'tax.eway.threshold_paise', 'default', '5000000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): CGST Rules 2017 r.138(1), consignments above ₹50,000. State overrides come with the first rule pack.',
    'Was eway.ts EWAY_BILL_THRESHOLD_PAISE.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273009', 'invoice.freight.sac', 'default', '"996812"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): SAC 996812, courier services (scheme of classification of services, Notification 11/2017-Central Tax (Rate)).',
    'Was logistics rules.ts FREIGHT_SAC.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273010', 'invoice.fees.sac', 'default', '"998599"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): SAC 998599, other support services n.e.c. (invoices-and-tax.md Q1).',
    'Was Payments invoices.ts FEE_SAC.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273011', 'invoice.services.default_sac', 'default', '"9954"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): SAC heading 9954, construction services.',
    'Was Payments invoices.ts DEFAULT_SERVICE_SAC.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R273012', 'invoice.series.pattern', 'default', '"{prefix}/{fy}/{seq:6}"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R2-73), pending CA review (R2-71): CGST Rules 2017 r.46(b), a consecutive serial number of up to 16 characters, unique for a financial year.',
    'Was Payments invoices.ts nextNumber.', 'system', now(), 'system', now());
--> statement-breakpoint
-- Running instances reload the register (C9).
INSERT INTO config_revision (id, revision) VALUES (1, 1)
  ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
--> statement-breakpoint
-- The rates an HSN or SAC may take are the register's `tax.gst.allowed_rates_bps` in force from the
-- row's date, checked by Pricing; the database keeps only the hard bounds (0 to 100%).
ALTER TABLE tax_rates DROP CONSTRAINT tax_rates_slab_ck;
--> statement-breakpoint
ALTER TABLE tax_rates ADD CONSTRAINT tax_rates_rate_ck CHECK (rate_bps BETWEEN 0 AND 10000);
