const assert = require("node:assert/strict");
const test = require("node:test");

const { createSqlClinicNotificationRepository } = require("../src/data/create-sql-clinic-notification-repository");

function createPool(query) {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || /set_config\('app\.clinic_id'/.test(sql)) return { rows: [] };
      return query(sql, parameters);
    },
    release() {},
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("clinic notification list filters by clinic and returns only display fields", async () => {
  const notifications = [{
    id: "0fb74f7e-9b62-4629-970f-baa33944f85b", notification_type: "reservation_cancelled",
    reservation_number: "R-000021", visit_date: "2027-01-10", visit_time: "09:30:00", acknowledged_at: null,
  }];
  const { calls, pool } = createPool(async () => ({ rows: notifications }));
  const repository = createSqlClinicNotificationRepository(pool);

  assert.deepEqual(await repository.listForClinic("clinic-1"), notifications);
  assert.equal(calls[1].sql, "SELECT set_config('app.clinic_id', $1, true)");
  assert.deepEqual(calls[1].parameters, ["clinic-1"]);
  assert.match(calls[2].sql, /FROM clinic_notifications[\s\S]*JOIN reservations/i);
  assert.match(calls[2].sql, /WHERE clinic_notifications\.clinic_id = \$1/i);
  assert.match(calls[2].sql, /COALESCE\(clinic_notifications\.details->>'visitDate'/i);
  assert.match(calls[2].sql, /COALESCE\(clinic_notifications\.details->>'visitTime'/i);
  assert.doesNotMatch(calls[2].sql, /patient_name|birth_date|phone_number/i);
  assert.deepEqual(calls[2].parameters, ["clinic-1", 25]);
});

test("acknowledging a notification is scoped by both notification and clinic ID", async () => {
  const notification = { id: "0fb74f7e-9b62-4629-970f-baa33944f85b", clinic_id: "clinic-1", acknowledged_at: "2027-01-10T01:00:00.000Z" };
  const { calls, pool } = createPool(async (sql) => /UPDATE clinic_notifications/i.test(sql) ? { rows: [notification] } : { rows: [] });
  const repository = createSqlClinicNotificationRepository(pool);

  assert.deepEqual(await repository.acknowledgeForClinic(notification.id, "clinic-1"), notification);
  assert.match(calls[2].sql, /UPDATE clinic_notifications\s+SET acknowledged_at = COALESCE\(acknowledged_at, now\(\)\)/i);
  assert.match(calls[2].sql, /WHERE id = \$1 AND clinic_id = \$2/i);
  assert.deepEqual(calls[2].parameters, [notification.id, "clinic-1"]);
});

test("notification RLS isolates reads and acknowledgements by clinic", async () => {
  const migration = await require("node:fs/promises").readFile("migrations/0016_clinic_notifications.sql", "utf8");
  assert.match(migration, /clinic_notifications_clinic_read[\s\S]*FOR SELECT TO hoscli_app[\s\S]*clinic_id = NULLIF\(current_setting\('app\.clinic_id', true\)/i);
  assert.match(migration, /clinic_notifications_clinic_acknowledge[\s\S]*FOR UPDATE TO hoscli_app[\s\S]*clinic_id = NULLIF\(current_setting\('app\.clinic_id', true\)/i);
  assert.match(migration, /clinic_notifications_hospital_insert[\s\S]*FOR INSERT TO hoscli_app[\s\S]*app\.actor_role/i);
  assert.match(migration, /FOREIGN KEY \(reservation_event_id, clinic_id, reservation_id\)[\s\S]*REFERENCES reservation_events \(id, clinic_id, reservation_id\)/i);
});

test("reschedule notification migration stores the exact changed date and time", async () => {
  const migration = await require("node:fs/promises").readFile("migrations/0017_clinic_reschedule_notifications.sql", "utf8");
  assert.match(migration, /ADD COLUMN details jsonb NOT NULL DEFAULT '\{\}'::jsonb/i);
  assert.match(migration, /notification_type IN \('reservation_cancelled', 'reservation_rescheduled'\)/i);
});
