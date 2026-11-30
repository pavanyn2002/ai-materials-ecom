CREATE TABLE "growth_point_accounts" (
	"org_id" text PRIMARY KEY NOT NULL,
	"balance" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_point_accounts_ck" CHECK ("growth_point_accounts"."balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "growth_points" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"ref" text NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_points_ck" CHECK ("growth_points"."delta" <> 0 and "growth_points"."reason" in ('earned', 'referral', 'redeemed', 'expired', 'reversed', 'restored') and ("growth_points"."delta" > 0) = ("growth_points"."reason" in ('earned', 'referral', 'restored')) and ("growth_points"."expires_at" is not null) = ("growth_points"."reason" in ('earned', 'referral')))
);
--> statement-breakpoint
CREATE TABLE "growth_referral_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"owner_org_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_referral_codes_ck" CHECK ("growth_referral_codes"."owner_kind" in ('customer', 'trade', 'vendor') and ("growth_referral_codes"."owner_kind" = 'customer') = ("growth_referral_codes"."owner_org_id" is null) and "growth_referral_codes"."code" ~ '^[A-Z2-9]{8}$')
);
--> statement-breakpoint
CREATE TABLE "growth_referrals" (
	"id" text PRIMARY KEY NOT NULL,
	"code_id" text NOT NULL,
	"kind" text NOT NULL,
	"referrer_user_id" text NOT NULL,
	"referrer_org_id" text,
	"referred_user_id" text NOT NULL,
	"referred_org_id" text,
	"status" text NOT NULL,
	"qualified_by" text,
	"referrer_coupon_id" text,
	"referred_coupon_id" text,
	"flag" text,
	"void_reason" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_referrals_ck" CHECK ("growth_referrals"."kind" in ('customer', 'trade', 'vendor') and "growth_referrals"."status" in ('attributed', 'qualified', 'rewarded', 'void') and ("growth_referrals"."kind" = 'customer') = ("growth_referrals"."referred_org_id" is null) and ("growth_referrals"."status" in ('attributed', 'void') or "growth_referrals"."qualified_by" is not null) and ("growth_referrals"."status" <> 'void' or "growth_referrals"."void_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "growth_settings" (
	"version" integer PRIMARY KEY NOT NULL,
	"customer_reward_paise" bigint NOT NULL,
	"customer_min_order_paise" bigint NOT NULL,
	"vendor_reward_paise" bigint NOT NULL,
	"vendor_min_order_paise" bigint NOT NULL,
	"trade_referral_points" integer NOT NULL,
	"earn_points_per_100" integer NOT NULL,
	"point_value_paise" bigint NOT NULL,
	"points_expiry_months" integer NOT NULL,
	"min_redeem_points" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_settings_ck" CHECK ("growth_settings"."version" >= 1 and "growth_settings"."customer_reward_paise" >= 0 and "growth_settings"."customer_min_order_paise" >= 0 and "growth_settings"."vendor_reward_paise" >= 0 and "growth_settings"."vendor_min_order_paise" >= 0 and "growth_settings"."trade_referral_points" >= 0 and "growth_settings"."earn_points_per_100" between 0 and 100 and "growth_settings"."point_value_paise" between 1 and 10000 and "growth_settings"."points_expiry_months" between 1 and 60 and "growth_settings"."min_redeem_points" >= 1)
);
--> statement-breakpoint
ALTER TABLE "growth_points" ADD CONSTRAINT "growth_points_org_id_growth_point_accounts_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "growth_point_accounts"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_referrals" ADD CONSTRAINT "growth_referrals_code_id_growth_referral_codes_id_fk" FOREIGN KEY ("code_id") REFERENCES "growth_referral_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "growth_points_reason_ref_uq" ON "growth_points" USING btree ("org_id","reason","ref");--> statement-breakpoint
CREATE INDEX "growth_points_org_idx" ON "growth_points" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_referral_codes_code_uq" ON "growth_referral_codes" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_referral_codes_user_uq" ON "growth_referral_codes" USING btree ("owner_user_id") WHERE "growth_referral_codes"."owner_org_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "growth_referral_codes_org_uq" ON "growth_referral_codes" USING btree ("owner_org_id") WHERE "growth_referral_codes"."owner_org_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "growth_referrals_person_uq" ON "growth_referrals" USING btree ("referred_user_id") WHERE "growth_referrals"."kind" = 'customer';--> statement-breakpoint
CREATE UNIQUE INDEX "growth_referrals_org_uq" ON "growth_referrals" USING btree ("referred_org_id") WHERE "growth_referrals"."referred_org_id" is not null;--> statement-breakpoint
CREATE INDEX "growth_referrals_referrer_idx" ON "growth_referrals" USING btree ("referrer_user_id","created_at");--> statement-breakpoint
CREATE INDEX "growth_referrals_status_idx" ON "growth_referrals" USING btree ("status","created_at");