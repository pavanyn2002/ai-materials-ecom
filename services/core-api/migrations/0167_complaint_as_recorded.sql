-- A complaint as recorded, and complaints the National Consumer Helpline forwards
-- (docs/design/consumer-protection-2026.md CP8, CP9; plan TC-01). Written by hand, as
-- drizzle-kit would write it; its snapshot follows 0166's.
--
-- support_tickets.external_ref: NCH's docket number for a complaint it forwarded through its
-- convergence programme (channel `nch`, a grievance); none on any other channel.
--
-- The complainant's copy is the complaint as it was recorded, so it is never edited: an entry is
-- never deleted, and changes only by erasure under the data-rights path (support/personal-data.ts,
-- its body set to "[erased]"); a ticket's subject likewise, and how it reached us (channel, docket,
-- who logged it and when) never changes.
ALTER TABLE "support_tickets" ADD COLUMN "external_ref" text;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_external_ref_ck" CHECK (("support_tickets"."channel" = 'nch') = ("support_tickets"."external_ref" is not null)
        and ("support_tickets"."external_ref" is null or "support_tickets"."external_ref" ~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,39}$'));--> statement-breakpoint
CREATE UNIQUE INDEX "support_tickets_external_ref_uq" ON "support_tickets" USING btree ("external_ref") WHERE "support_tickets"."external_ref" is not null;--> statement-breakpoint
CREATE FUNCTION support_ticket_entries_as_recorded() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ticket entries are kept as recorded' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body AND NEW.body IS DISTINCT FROM '[erased]' THEN
    RAISE EXCEPTION 'a ticket entry changes only by erasure' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'body') IS DISTINCT FROM (to_jsonb(OLD) - 'body') THEN
    RAISE EXCEPTION 'a ticket entry changes only by erasure' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER support_ticket_entries_as_recorded BEFORE UPDATE OR DELETE ON support_ticket_entries
  FOR EACH ROW EXECUTE FUNCTION support_ticket_entries_as_recorded();
--> statement-breakpoint
CREATE FUNCTION support_tickets_as_recorded() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.subject IS DISTINCT FROM OLD.subject AND NEW.subject IS DISTINCT FROM '[erased]' THEN
    RAISE EXCEPTION 'a ticket''s subject changes only by erasure' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.channel, NEW.external_ref, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.channel, OLD.external_ref, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'how a ticket was recorded never changes' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER support_tickets_as_recorded BEFORE UPDATE ON support_tickets
  FOR EACH ROW EXECUTE FUNCTION support_tickets_as_recorded();
