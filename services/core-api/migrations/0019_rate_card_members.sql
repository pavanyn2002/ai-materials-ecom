-- A member's own rate cards belong to one organisation (docs/design/templates.md §4): the owner
-- is `member` with `org_…:usr_…`, so a card never follows its author into another organisation.
-- Personal cards from before this change (local builds only) go; rates are append-only, so the
-- guard is lifted for this one cleanup.
ALTER TABLE pricing_rates DISABLE TRIGGER pricing_rates_immutable;
--> statement-breakpoint
DELETE FROM pricing_rates WHERE card_id IN (SELECT id FROM pricing_rate_cards WHERE owner_kind = 'user');
--> statement-breakpoint
ALTER TABLE pricing_rates ENABLE TRIGGER pricing_rates_immutable;
--> statement-breakpoint
DELETE FROM pricing_rate_cards WHERE owner_kind = 'user';
--> statement-breakpoint
ALTER TABLE pricing_rate_cards DROP CONSTRAINT pricing_rate_cards_owner_ck;
--> statement-breakpoint
ALTER TABLE pricing_rate_cards ADD CONSTRAINT pricing_rate_cards_owner_ck CHECK (
  owner_kind IN ('platform', 'org', 'member')
  AND (owner_kind = 'platform') = (owner_id = '')
  AND (owner_kind <> 'member' OR owner_id ~ '^org_[0-9A-Z]{26}:usr_[0-9A-Z]{26}$')
  AND status IN ('active', 'archived')
);
