CREATE TABLE "staff_handoffs" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"session_token_enc" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "staff_logins" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"nonce" text NOT NULL,
	"code_verifier_enc" text NOT NULL,
	"return_to" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "staff" ALTER COLUMN "oidc_issuer" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ALTER COLUMN "oidc_subject" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "email_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "email_enc" text NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_handoffs" ADD CONSTRAINT "staff_handoffs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_email_hash_unique" UNIQUE("email_hash");