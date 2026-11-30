-- Scheduling guards (docs/design/scheduling.md S1, S4). No double booking: before a booking
-- becomes or stays confirmed, take a lock for its calendar, then refuse it if another confirmed
-- booking's blocked range overlaps. The lock makes concurrent requests for one calendar queue,
-- and plpgsql takes a fresh snapshot per query, so the second sees the first once it commits.
CREATE FUNCTION scheduling_no_overlap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'confirmed' THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('scheduling:' || NEW.resource_id, 0));
  IF EXISTS (
    SELECT 1 FROM scheduling_bookings b
    WHERE b.resource_id = NEW.resource_id
      AND b.status = 'confirmed'
      AND b.id <> NEW.id
      AND b.blocked_from < NEW.blocked_until
      AND NEW.blocked_from < b.blocked_until
  ) THEN
    RAISE EXCEPTION 'booking overlaps another on calendar %', NEW.resource_id USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER scheduling_bookings_no_overlap
  BEFORE INSERT OR UPDATE OF status, resource_id, blocked_from, blocked_until ON scheduling_bookings
  FOR EACH ROW EXECUTE FUNCTION scheduling_no_overlap();
--> statement-breakpoint
-- History is never rewritten (S4): bookings are not deleted, and a booking keeps its calendar,
-- time and subject; a reschedule is a new booking.
CREATE FUNCTION scheduling_booking_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bookings are cancelled, not deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.resource_id <> OLD.resource_id OR NEW.starts_at <> OLD.starts_at
     OR NEW.ends_at <> OLD.ends_at OR NEW.subject_ref <> OLD.subject_ref THEN
    RAISE EXCEPTION 'a booking keeps its calendar, time and subject' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER scheduling_bookings_fixed BEFORE UPDATE OR DELETE ON scheduling_bookings
  FOR EACH ROW EXECUTE FUNCTION scheduling_booking_fixed();
--> statement-breakpoint
ALTER TABLE scheduling_bookings ADD CONSTRAINT scheduling_bookings_ck CHECK (
  status IN ('confirmed', 'rescheduled', 'cancelled', 'completed', 'no_show')
  AND type IN ('consult', 'site_visit', 'quick_job')
  AND subject_kind IN ('user', 'org')
  AND starts_at < ends_at
  AND blocked_from <= starts_at
  AND blocked_until >= ends_at
);
--> statement-breakpoint
ALTER TABLE scheduling_hours ADD CONSTRAINT scheduling_hours_ck CHECK (
  weekday BETWEEN 1 AND 7 AND start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute
);
--> statement-breakpoint
ALTER TABLE scheduling_time_off ADD CONSTRAINT scheduling_time_off_ck CHECK (starts_at < ends_at);
--> statement-breakpoint
ALTER TABLE scheduling_resources ADD CONSTRAINT scheduling_resources_ck CHECK (
  kind IN ('staff', 'vendor') AND status IN ('active', 'inactive')
);
