-- Contractor reports (docs/design/contractor-reports.md §7; FG-28). No tables: the reports are
-- read from their owners on each request (R1). This only ships the statutory setting as a dated
-- row (configuration.md C6), an engineering reading, not legal advice; CA/lawyer to confirm.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG28001', 'reports.payables.msme_days', 'default', '45',
    '2006-10-02T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-28), CA/lawyer to confirm: an MSME supplier is paid within the agreed days, at most 45 days from acceptance of the goods or services, or 15 without a written agreement (MSMED Act 2006 s.15); Income-tax Act 1961 s.43B(h) allows the deduction only when paid within that time.',
    NULL, 'system', now(), 'system', now());
