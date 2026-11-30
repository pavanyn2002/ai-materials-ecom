CREATE TABLE "financing_applications" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"product" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"tenure_months" integer NOT NULL,
	"provider" text NOT NULL,
	"partner_ref" text,
	"status" text NOT NULL,
	"consent_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"consent_fields" text[] NOT NULL,
	"continue_url" text,
	"sanctioned_paise" bigint,
	"kfs" jsonb,
	"offer_expires_at" timestamp with time zone,
	"kfs_accepted_at" timestamp with time zone,
	"kfs_version" text,
	"decline_reason" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "financing_applications_ck" CHECK ("financing_applications"."amount_paise" > 0 and "financing_applications"."tenure_months" between 3 and 60
        and ("financing_applications"."sanctioned_paise" is null) = ("financing_applications"."kfs" is null)
        and ("financing_applications"."sanctioned_paise" is null or "financing_applications"."sanctioned_paise" between 1 and "financing_applications"."amount_paise")
        and ("financing_applications"."status" not in ('approved', 'accepted') or "financing_applications"."kfs" is not null)
        and ("financing_applications"."status" <> 'accepted' or "financing_applications"."kfs_accepted_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "financing_disbursals" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"intent_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"partner_disbursal_ref" text,
	"failure_reason" text,
	"asked_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "financing_disbursals_intent_id_unique" UNIQUE("intent_id"),
	CONSTRAINT "financing_disbursals_ck" CHECK ("financing_disbursals"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "pricing_promotions" DROP CONSTRAINT "pricing_promotions_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "emi_plan" jsonb;--> statement-breakpoint
ALTER TABLE "pricing_promotions" ADD COLUMN "emi_tenures" integer[];--> statement-breakpoint
ALTER TABLE "financing_disbursals" ADD CONSTRAINT "financing_disbursals_application_id_financing_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "financing_applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "financing_applications_subject_idx" ON "financing_applications" USING btree ("subject_kind","subject_id","created_at");--> statement-breakpoint
CREATE INDEX "financing_applications_customer_idx" ON "financing_applications" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "financing_applications_partner_uq" ON "financing_applications" USING btree ("provider","partner_ref") WHERE "financing_applications"."partner_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "financing_applications_open_uq" ON "financing_applications" USING btree ("subject_kind","subject_id") WHERE "financing_applications"."status" in ('submitted', 'approved', 'accepted');--> statement-breakpoint
CREATE INDEX "financing_disbursals_application_idx" ON "financing_disbursals" USING btree ("application_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "financing_disbursals_hold_uq" ON "financing_disbursals" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financing_disbursals_ref_uq" ON "financing_disbursals" USING btree ("partner_disbursal_ref") WHERE "financing_disbursals"."partner_disbursal_ref" is not null;--> statement-breakpoint
CREATE INDEX "financing_disbursals_unasked_idx" ON "financing_disbursals" USING btree ("status","asked_at") WHERE "financing_disbursals"."partner_disbursal_ref" is null;--> statement-breakpoint
ALTER TABLE "pricing_promotions" ADD CONSTRAINT "pricing_promotions_ck" CHECK (("pricing_promotions"."kind" = 'coupon') = ("pricing_promotions"."code" is not null)
        and ("pricing_promotions"."benefit_kind" = 'percent' and "pricing_promotions"."benefit_bps" between 1 and 9000 and "pricing_promotions"."benefit_paise" is null
          or "pricing_promotions"."benefit_kind" = 'amount' and "pricing_promotions"."benefit_paise" > 0 and "pricing_promotions"."benefit_bps" is null and "pricing_promotions"."cap_paise" is null
          or "pricing_promotions"."benefit_kind" = 'subvention' and "pricing_promotions"."benefit_bps" is null and "pricing_promotions"."benefit_paise" is null and "pricing_promotions"."cap_paise" is null)
        and ("pricing_promotions"."kind" = 'no_cost_emi') = ("pricing_promotions"."benefit_kind" = 'subvention')
        and ("pricing_promotions"."kind" = 'no_cost_emi') = ("pricing_promotions"."emi_tenures" is not null and cardinality("pricing_promotions"."emi_tenures") between 1 and 6)
        and ("pricing_promotions"."cap_paise" is null or "pricing_promotions"."cap_paise" > 0)
        and "pricing_promotions"."min_goods_paise" >= 0 and "pricing_promotions"."ends_at" > "pricing_promotions"."starts_at"
        and "pricing_promotions"."budget_paise" > 0 and "pricing_promotions"."reserved_paise" >= 0 and "pricing_promotions"."spent_paise" >= 0
        and "pricing_promotions"."reserved_paise" + "pricing_promotions"."spent_paise" <= "pricing_promotions"."budget_paise"
        and "pricing_promotions"."per_customer" >= 1 and ("pricing_promotions"."total_uses" is null or "pricing_promotions"."total_uses" >= 1)) NOT VALID;--> statement-breakpoint
ALTER TABLE "pricing_promotions" VALIDATE CONSTRAINT "pricing_promotions_ck";