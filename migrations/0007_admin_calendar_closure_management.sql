GRANT INSERT, DELETE ON calendar_exceptions TO hoscli_app;

ALTER TABLE calendar_exceptions FORCE ROW LEVEL SECURITY;

CREATE POLICY calendar_exceptions_admin_insert ON calendar_exceptions
  FOR INSERT TO hoscli_app
  WITH CHECK (current_setting('app.actor_role', true) = 'admin');

CREATE POLICY calendar_exceptions_admin_delete ON calendar_exceptions
  FOR DELETE TO hoscli_app
  USING (current_setting('app.actor_role', true) = 'admin');
