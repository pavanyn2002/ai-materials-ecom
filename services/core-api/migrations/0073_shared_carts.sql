CREATE TABLE "commerce_shared_cart_takes" (
	"shared_cart_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"taken_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_shared_carts" (
	"id" text PRIMARY KEY NOT NULL,
	"sharer_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"lines" jsonb NOT NULL,
	"note" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"first_opened_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"opened_count" integer DEFAULT 0 NOT NULL,
	"taken_count" integer DEFAULT 0 NOT NULL,
	"bought_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_shared_carts_ck" CHECK (jsonb_array_length("commerce_shared_carts"."lines") between 1 and 100 and ("commerce_shared_carts"."note" is null or char_length("commerce_shared_carts"."note") <= 300) and "commerce_shared_carts"."opened_count" >= 0 and "commerce_shared_carts"."taken_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "commerce_shared_cart_takes" ADD CONSTRAINT "commerce_shared_cart_takes_shared_cart_id_commerce_shared_carts_id_fk" FOREIGN KEY ("shared_cart_id") REFERENCES "commerce_shared_carts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_shared_cart_takes_uq" ON "commerce_shared_cart_takes" USING btree ("shared_cart_id","customer_id");--> statement-breakpoint
CREATE INDEX "commerce_shared_cart_takes_customer_idx" ON "commerce_shared_cart_takes" USING btree ("customer_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_shared_carts_token_uq" ON "commerce_shared_carts" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "commerce_shared_carts_sharer_idx" ON "commerce_shared_carts" USING btree ("sharer_id","created_at");