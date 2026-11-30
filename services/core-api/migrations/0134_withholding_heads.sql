-- Withholding heads as data (docs/design/adaptability.md §4.3, R3-17). A statutory key has no
-- silent default (configuration.md C6): the heads in force and today's two heads' citation, name,
-- regime and return are seeded as active rows, made and activated by `system`, cited, from the GST
-- appointed day like 0095's, so every document already made is covered. ECOM_TDS's rates, ceiling
-- and section stay `tax.tds.ecommerce.*`, GST_TCS's rate `tax.gst_tcs.rate_bps`, and both heads'
-- computation and accounts stay code, for one release (their `head:` scopes are held). The Income-tax
-- Act 2025's section and payment code for 194-O come with the CA's rows (rule pack v2, R3-19).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000R317001', 'tax.withholding.heads', 'default', '["ECOM_TDS", "GST_TCS"]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17), pending CA review: TDS by an e-commerce operator (Income-tax Act 1961 s.194-O) and TCS by an e-commerce operator (CGST Act 2017 s.52).',
    'The heads the code had: breakdown tdsPaise and tcs*Paise.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317002', 'tax.withholding.regime', 'head:ECOM_TDS', '"INCOME_TAX"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): income tax deducted at source.', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317003', 'tax.withholding.act', 'head:ECOM_TDS', '"Income-tax Act, 1961"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17), pending CA review: Income-tax Act 1961 s.194-O. The Income-tax Act 2025 (in force 01-04-2026) and its section are for the CA to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317004', 'tax.withholding.label', 'head:ECOM_TDS', '"TDS on e-commerce payouts"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): what statements call the head.', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317005', 'tax.withholding.return_form', 'head:ECOM_TDS', '"TDS_26Q"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17), pending CA review: the quarterly TDS statement (Form 26Q) and its payment code.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317006', 'tax.withholding.regime', 'head:GST_TCS', '"GST"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): GST collected at source.', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317007', 'tax.withholding.act', 'head:GST_TCS', '"Central Goods and Services Tax Act, 2017"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): CGST Act 2017 s.52.', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317008', 'tax.withholding.section', 'head:GST_TCS', '"52"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): CGST Act 2017 s.52(1).', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317009', 'tax.withholding.label', 'head:GST_TCS', '"GST TCS by the e-commerce operator"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): what statements call the head.', NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R317010', 'tax.withholding.return_form', 'head:GST_TCS', '"GSTR_8"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-17): GSTR-8, per state registration (cities.md C6).', NULL, 'system', now(), 'system', now());
