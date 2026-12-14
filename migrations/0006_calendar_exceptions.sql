CREATE TABLE calendar_exceptions (
  calendar_date date PRIMARY KEY,
  exception_type text NOT NULL CHECK (exception_type IN ('hospital_closed')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON calendar_exceptions TO hoscli_app;

ALTER TABLE calendar_exceptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY calendar_exceptions_read_only ON calendar_exceptions
  FOR SELECT TO hoscli_app
  USING (true);
