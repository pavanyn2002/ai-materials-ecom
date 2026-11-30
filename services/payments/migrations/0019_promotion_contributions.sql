ALTER TABLE "refunds" DROP CONSTRAINT "refunds_amount_ck";--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "contribution_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "contribution_returned_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "contribution_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_contribution_ck" CHECK (contribution_paise between 0 and amount_paise - 1
        and contribution_returned_paise between 0 and contribution_paise
        and refunded_paise - contribution_returned_paise <= amount_paise - contribution_paise);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_ck" CHECK (amount_paise > 0 and contribution_paise >= 0);