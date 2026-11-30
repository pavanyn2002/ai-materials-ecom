-- E-invoicing's statutory settings (docs/design/adaptability.md §4.4, R3-18). A statutory key has no
-- silent default (configuration.md C6): each is seeded as an active row, made and activated by
-- `system`, cited, from the GST appointed day like 0134's. The shipped values make e-invoicing
-- apply nowhere (`none`) until the owner and the CA give {Brand}'s aggregate turnover and each
-- registration's date (D39, §15 Q1): Finance then dates a row per state (`state:<code>`) or for
-- every registration (the default), two people, cited. The kinds are {Brand}'s own invoices; the
-- IRP schema is INV-01 v1.1, the version Payments builds.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000R318001', 'tax.einvoice.applicable_from', 'default', '"none"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-18), pending the owner and the CA: e-invoicing (CGST Rules 2017 r.48(4), Notification 13/2020-CT as amended) applies once aggregate turnover passes the notified threshold; the platform''s date per registration is not yet given (D39).',
    'none: no registration e-invoices.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R318002', 'tax.einvoice.document_kinds', 'default',
    '["commission", "platform_fee", "service_9_5", "subscription", "credit_note"]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-18), pending CA review: the platform''s own invoices and credit notes to a registered recipient (CGST Rules r.48(4)).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000R318003', 'tax.einvoice.schema_version', 'default', '"1.1"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-18): the IRP''s e-invoice schema INV-01 version 1.1 (GSTN, notified with Notification 60/2020-CT).',
    NULL, 'system', now(), 'system', now());
