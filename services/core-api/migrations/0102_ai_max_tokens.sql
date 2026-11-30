-- The AI call log records a draft cut short by its output ceiling (max_tokens) apart from invalid
-- output (R2-74 review). Only a widened CHECK: the previous release never writes it (ADR-0019), and
-- NOT VALID, as widening cannot fail a row: no scan under the exclusive lock while AI calls are logged.
-- The next release may VALIDATE it (a lock that lets writes go on).
ALTER TABLE "ai_calls" DROP CONSTRAINT "ai_calls_ck";--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_ck" CHECK ("ai_calls"."outcome" in ('ok', 'invalid_output', 'refused', 'failed', 'quota', 'disabled', 'max_tokens')
        and "ai_calls"."input_tokens" >= 0 and "ai_calls"."output_tokens" >= 0 and "ai_calls"."latency_ms" >= 0) NOT VALID;