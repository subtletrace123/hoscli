ALTER TABLE print_jobs
  ADD COLUMN lease_expires_at timestamptz;

ALTER TABLE print_jobs
  ADD CONSTRAINT print_jobs_processing_lease_check
  CHECK ((status = 'processing') = (lease_expires_at IS NOT NULL));

CREATE INDEX print_jobs_expired_lease_idx
  ON print_jobs (lease_expires_at, id)
  WHERE status = 'processing';

GRANT UPDATE (status, attempt_count, updated_at, lease_expires_at)
  ON print_jobs TO hoscli_app;
