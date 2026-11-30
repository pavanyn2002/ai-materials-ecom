CREATE INDEX "otp_challenges_created_idx" ON "otp_challenges" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sessions_issued_idx" ON "sessions" USING btree ("issued_at");--> statement-breakpoint
CREATE INDEX "staff_handoffs_session_idx" ON "staff_handoffs" USING btree ("session_id");