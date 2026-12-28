ALTER TABLE reservations
  ADD COLUMN idempotency_key uuid;

CREATE UNIQUE INDEX reservations_clinic_idempotency_key_idx
  ON reservations (clinic_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
