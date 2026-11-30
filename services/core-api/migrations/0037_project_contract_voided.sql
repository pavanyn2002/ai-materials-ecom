-- A declined change (docs/design/milestones.md §7a, decided 2026-10-15): the last version both
-- parties signed stays in force, and the unsigned versions after it are voided. Only the status
-- moves; the terms stay frozen (project_contract_frozen).
ALTER TABLE project_contracts DROP CONSTRAINT project_contracts_status_ck;
--> statement-breakpoint
ALTER TABLE project_contracts ADD CONSTRAINT project_contracts_status_ck CHECK (
  status IN ('generated', 'signing', 'signed', 'voided')
);
