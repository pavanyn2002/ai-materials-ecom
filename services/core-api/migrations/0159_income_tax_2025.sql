-- The Income-tax Act 2025 as the shipped mapping, and the cash guard (plan TC-02; owner,
-- 2026-10-31, PRODUCT_PLAN.md §3.2 and Phase FC). Data only: its snapshot is 0158's.
--
-- From 1 April 2026 (the Act's commencement) the e-commerce TDS head cites s.393(1) Table Sl. 8(v)
-- (the 1961 Act's 194-O), is deducted under the 2025 Act, filed in Form 140 (was 26Q) and certified
-- in Form 131 (was 16A). The 1961 Act's mapping stays in force before that date, as seeded by 0095
-- and 0134 and here for the two new form keys, so a document dated earlier prints what it did; a
-- later dated, two-person row of the same keys names the 1961 forms again (switching back).
--
-- Cash a business enters by hand is refused at ₹2,00,000 from one person in a day, for one
-- transaction or for one event (s.186 of the 2025 Act; the 1961 Act's s.269ST, in force from
-- 1 April 2017). Every value is the CA's to confirm (docs/compliance-checklist.md §14.1, §14.4).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000TC02001', 'tax.tds.ecommerce.section_label', 'default', '"s.393(1) Table Sl. 8(v) (ex 194-O)"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: Income-tax Act 2025 s.393(1), Table, Sl. 8(v), TDS by an e-commerce operator (the 1961 Act''s s.194-O), in force 01-04-2026.',
    'Was 194-O from 0095.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02002', 'tax.withholding.act', 'head:ECOM_TDS', '"Income-tax Act, 2025"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: the Income-tax Act 2025, in force 01-04-2026, repealing the Income-tax Act 1961 for tax years from 2026-27.',
    'Was the Income-tax Act, 1961 from 0134.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02003', 'tax.withholding.return_form', 'head:ECOM_TDS', '"TDS_140"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: the quarterly TDS statement in Form 140 under the Income-tax Act 2025 (the 1961 Act''s Form 26Q).',
    'Was TDS_26Q from 0134.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02004', 'tax.tds.ecommerce.return_form_label', 'default', '"Form 26Q"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02): the quarterly TDS statement under the Income-tax Act 1961 (Form 26Q, Income-tax Rules 1962 r.31A).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02005', 'tax.tds.ecommerce.return_form_label', 'default', '"Form 140"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: the quarterly TDS statement under the Income-tax Act 2025 and its rules, Form 140 (was Form 26Q).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02006', 'tax.tds.ecommerce.certificate_form_label', 'default', '"Form 16A"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02): the payee''s quarterly TDS certificate under the Income-tax Act 1961 (Form 16A, Income-tax Rules 1962 r.31).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02007', 'tax.tds.ecommerce.certificate_form_label', 'default', '"Form 131"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: the payee''s quarterly TDS certificate under the Income-tax Act 2025 and its rules, Form 131 (was Form 16A).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02008', 'tax.cash_receipts.enabled', 'default', 'true',
    '2017-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: no person receives ₹2,00,000 or more in cash from a person in a day, for one transaction or for one event or occasion (Income-tax Act 2025 s.186; the 1961 Act''s s.269ST from 01-04-2017).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02009', 'tax.cash_receipts.limit_paise', 'default', '20000000',
    '2017-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: ₹2,00,000 (Income-tax Act 2025 s.186; the 1961 Act''s s.269ST).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02010', 'tax.cash_receipts.scopes', 'default', '["day", "transaction", "event"]',
    '2017-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: in aggregate from a person in a day, for a single transaction, and for transactions relating to one event or occasion (Income-tax Act 2025 s.186; the 1961 Act''s s.269ST(a) to (c)).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02011', 'tax.cash_receipts.section_label', 'default', '"269ST"',
    '2017-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02): Income-tax Act 1961 s.269ST, inserted by the Finance Act 2017 from 01-04-2017.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TC02012', 'tax.cash_receipts.section_label', 'default', '"s.186 (ex 269ST)"',
    '2026-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-02), CA to confirm: Income-tax Act 2025 s.186 (the 1961 Act''s s.269ST), in force 01-04-2026.',
    NULL, 'system', now(), 'system', now());
