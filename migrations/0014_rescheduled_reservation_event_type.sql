ALTER TABLE reservation_events
  DROP CONSTRAINT reservation_events_event_type_check;

ALTER TABLE reservation_events
  ADD CONSTRAINT reservation_events_event_type_check
  CHECK (event_type IN ('created', 'updated', 'corrected', 'cancelled', 'rescheduled'));
