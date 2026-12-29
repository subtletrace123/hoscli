const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const test = require("node:test");
const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");

function createPool() {
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      return { rows: [{ id: "reservation-1", clinic_id: "clinic-1" }] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  return { calls, pool: { async connect() { return client; } } };
}

test("hospital reservation list uses a transaction-local hospital role and bounded query", async () => {
  const { calls, pool } = createPool();
  const repository = createSqlReservationRepository(pool);

  const result = await repository.listForHospital({ limit: 25, offset: 50 });

  assert.equal(result.length, 1);
  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.deepEqual(calls[1].parameters, ["hospital_staff"]);
  assert.match(calls[2].sql, /SELECT reservations\.id, reservations\.patient_name[\s\S]*FROM reservations JOIN clinics/i);
  assert.match(calls[2].sql, /LIMIT \$4 OFFSET \$5/i);
  assert.deepEqual(calls[2].parameters, [null, null, null, 25, 50]);
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("hospital reservation query binds optional filters before bounded pagination", async () => {
  const { calls, pool } = createPool();
  const repository = createSqlReservationRepository(pool);

  await repository.listForHospital({
    visitDate: "2027-06-14", referralCategory: "大腸", status: "confirmed", limit: 20, offset: 40,
  });

  assert.match(calls[2].sql, /visit_date = \$1/i);
  assert.match(calls[2].sql, /referral_category = \$2/i);
  assert.match(calls[2].sql, /status = \$3/i);
  assert.match(calls[2].sql, /LIMIT \$4 OFFSET \$5/i);
  assert.match(calls[2].sql, /reservations\.patient_name/i);
  assert.doesNotMatch(calls[2].sql, /birth_date|phone_number/i);
  assert.deepEqual(calls[2].parameters, ["2027-06-14", "大腸", "confirmed", 20, 40]);
});

test("hospital reservation list RLS policy permits only hospital staff reads", async () => {
  const migration = await readFile("migrations/0009_hospital_reservation_read.sql", "utf8");
  assert.match(migration, /CREATE POLICY reservations_hospital_staff_read[\s\S]*FOR SELECT TO hoscli_app[\s\S]*USING \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)/i);
  assert.doesNotMatch(migration, /FOR (?:ALL|INSERT|UPDATE|DELETE)/i);
});

test("hospital cancellation scopes update and history to the reservation clinic", async () => {
  const calls = [];
  const previous = { id: "reservation-1", clinic_id: "clinic-1", status: "confirmed" };
  const updated = { ...previous, status: "cancelled" };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations/i.test(sql)) return { rows: [updated] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 41 }] };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  const result = await repository.cancelForHospital("reservation-1", { role: "hospital_staff", accountId: "staff-1" });

  assert.deepEqual(result, updated);
  assert.equal(calls[1].sql, "SELECT set_config('app.actor_role', $1, true)");
  assert.equal(calls[2].sql, "SELECT * FROM reservations WHERE id = $1 FOR UPDATE");
  assert.deepEqual(calls[2].parameters, ["reservation-1"]);
  assert.equal(calls[3].sql, "SELECT set_config('app.clinic_id', $1, true)");
  assert.deepEqual(calls[3].parameters, ["clinic-1"]);
  assert.deepEqual(calls[4].parameters, ["cancelled", "reservation-1", "clinic-1"]);
  const event = calls.find(({ sql }) => /INSERT INTO reservation_events/i.test(sql));
  assert.match(event.sql, /RETURNING id/i);
  assert.deepEqual(event.parameters.slice(0, 5), ["reservation-1", "clinic-1", "cancelled", "hospital_staff", "staff-1"]);
  assert.deepEqual(JSON.parse(event.parameters[5]), { status: "confirmed" });
  assert.deepEqual(JSON.parse(event.parameters[6]), { status: "cancelled" });
  const notification = calls.find(({ sql }) => /INSERT INTO clinic_notifications/i.test(sql));
  assert.deepEqual(notification.parameters, ["clinic-1", "reservation-1", 41, "reservation_cancelled"]);
  assert.match(notification.sql, /INSERT INTO clinic_notifications[\s\S]*reservation_event_id/i);
  assert.equal(calls.at(-2).sql, "COMMIT");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("hospital cancellation does not update or duplicate history for missing or cancelled reservations", async (t) => {
  for (const [name, previous] of [
    ["missing", null],
    ["already cancelled", { id: "reservation-1", clinic_id: "clinic-1", status: "cancelled" }],
  ]) await t.test(name, async () => {
    const calls = [];
    const client = {
      async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: previous ? [previous] : [] };
        return { rows: [] };
      },
      release() {},
    };
    const repository = createSqlReservationRepository({ async connect() { return client; } });

    const result = await repository.cancelForHospital("reservation-1", { role: "hospital_staff", accountId: "staff-1" });

    assert.deepEqual(result, previous);
    assert.equal(calls.some(({ sql }) => /UPDATE reservations|INSERT INTO reservation_events/i.test(sql)), false);
  });
});

test("hospital cancellation rolls back when its clinic notification cannot be written", async () => {
  const calls = [];
  const previous = { id: "reservation-1", clinic_id: "clinic-1", status: "confirmed" };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservations/i.test(sql)) return { rows: [{ ...previous, status: "cancelled" }] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 41 }] };
      if (/INSERT INTO clinic_notifications/i.test(sql)) throw new Error("notification insert failed");
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  await assert.rejects(
    repository.cancelForHospital("reservation-1", { role: "hospital_staff", accountId: "staff-1" }),
    /notification insert failed/,
  );

  assert.equal(calls.at(-1).sql, "ROLLBACK");
  assert.equal(calls.some(({ sql }) => sql === "COMMIT"), false);
});

test("hospital cancellation RLS permits hospital staff updates only", async () => {
  const migration = await readFile("migrations/0010_hospital_reservation_cancellation.sql", "utf8");
  assert.match(migration, /CREATE POLICY reservations_hospital_staff_cancel[\s\S]*FOR UPDATE TO hoscli_app[\s\S]*USING \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)[\s\S]*WITH CHECK \(current_setting\('app\.actor_role', true\) = 'hospital_staff'\)/i);
});

test("hospital reschedule locks the reservation and records old and new date and time", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed",
    referral_category: "大腸",
    visit_date: new Date("2027-01-02T00:00:00.000Z"), visit_time: "09:30:00",
  };
  const updated = { ...previous, visit_date: new Date("2027-01-06T00:00:00.000Z"), visit_time: "11:30:00" };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations SET visit_date/i.test(sql)) return { rows: [updated] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 73 }] };
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  const result = await repository.rescheduleForHospital(
    "reservation-1",
    { visitDate: "2027-01-06", visitTime: "11:30" },
    { role: "hospital_staff", accountId: "staff-1" },
  );

  assert.deepEqual(result, updated);
  assert.deepEqual(calls[1].parameters, ["hospital_staff"]);
  assert.deepEqual(calls[2].parameters, ["reservation-1"]);
  assert.deepEqual(calls[3].parameters, ["2027-01-06", "11:30", "大腸"]);
  assert.deepEqual(calls[4].parameters, [new Date("2027-01-02T00:00:00.000Z"), "09:30:00", "大腸"]);
  assert.deepEqual(calls[5].parameters, ["clinic-1"]);
  assert.deepEqual(calls[6].parameters, ["2027-01-06", "11:30", "reservation-1", "clinic-1"]);
  const event = calls.find(({ sql }) => /INSERT INTO reservation_events/i.test(sql));
  assert.match(event.sql, /RETURNING id/i);
  assert.deepEqual(event.parameters.slice(0, 5), ["reservation-1", "clinic-1", "rescheduled", "hospital_staff", "staff-1"]);
  assert.deepEqual(JSON.parse(event.parameters[5]), { visitDate: "2027-01-02", visitTime: "09:30" });
  assert.deepEqual(JSON.parse(event.parameters[6]), { visitDate: "2027-01-06", visitTime: "11:30" });
  const notification = calls.find(({ sql }) => /INSERT INTO clinic_notifications/i.test(sql));
  assert.match(notification.sql, /details\)[\s\S]*\$5::jsonb/i);
  assert.deepEqual(notification.parameters.slice(0, 4), ["clinic-1", "reservation-1", 73, "reservation_rescheduled"]);
  assert.deepEqual(JSON.parse(notification.parameters[4]), { visitDate: "2027-01-06", visitTime: "11:30" });
});

test("hospital reschedule does not notify when date and time are unchanged", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed",
    visit_date: "2027-01-06", visit_time: "11:30:00",
  };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  const result = await repository.rescheduleForHospital(
    "reservation-1", { visitDate: "2027-01-06", visitTime: "11:30" },
  );

  assert.equal(result, previous);
  assert.equal(calls.some(({ sql }) => /UPDATE reservation_slots|UPDATE reservations|INSERT INTO reservation_events|INSERT INTO clinic_notifications/i.test(sql)), false);
});

test("hospital reschedule does not change cancelled or missing reservations", async (t) => {
  for (const [name, previous] of [
    ["missing", null],
    ["cancelled", { id: "reservation-1", clinic_id: "clinic-1", status: "cancelled" }],
  ]) await t.test(name, async () => {
    const calls = [];
    const client = {
      async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: previous ? [previous] : [] };
        return { rows: [] };
      },
      release() {},
    };
    const repository = createSqlReservationRepository({ async connect() { return client; } });

    const result = await repository.rescheduleForHospital("reservation-1", { visitDate: "2027-01-05", visitTime: "09:30" });

    assert.deepEqual(result, null);
    assert.equal(calls.some(({ sql }) => /UPDATE reservations|INSERT INTO reservation_events/i.test(sql)), false);
  });
});

test("hospital reschedule grants only the required reservation columns", async () => {
  const migration = await readFile("migrations/0011_hospital_reservation_reschedule.sql", "utf8");
  assert.match(migration, /GRANT UPDATE \(visit_date, visit_time\) ON reservations TO hoscli_app/i);
  assert.doesNotMatch(migration, /GRANT UPDATE ON reservations/i);
});

test("rescheduled is an allowed reservation event type in the follow-up migration", async () => {
  const migration = await readFile("migrations/0014_rescheduled_reservation_event_type.sql", "utf8");
  assert.match(migration, /DROP CONSTRAINT reservation_events_event_type_check/i);
  assert.match(migration, /CHECK \(event_type IN \([^)]*'rescheduled'[^)]*\)\)/i);
});

test("hospital reschedule rolls back when its history event cannot be written", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed",
    visit_date: "2027-01-02", visit_time: "09:30:00",
  };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations SET visit_date/i.test(sql)) return { rows: [{ ...previous, visit_date: "2027-01-06", visit_time: "11:30:00" }] };
      if (/INSERT INTO reservation_events/i.test(sql)) throw new Error("history insert failed");
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  await assert.rejects(
    repository.rescheduleForHospital("reservation-1", { visitDate: "2027-01-06", visitTime: "11:30" }),
    /history insert failed/,
  );

  assert.equal(calls.at(-2).sql, "ROLLBACK");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("clinic reschedule scopes the locked reservation, slot counters, and event to the session clinic", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed", referral_category: "大腸",
    visit_date: new Date("2027-01-02T00:00:00.000Z"), visit_time: "09:30:00",
  };
  const updated = { ...previous, visit_date: new Date("2027-01-06T00:00:00.000Z"), visit_time: "11:30:00" };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations SET visit_date/i.test(sql)) return { rows: [updated] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 74 }] };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  const result = await repository.rescheduleForClinic(
    "reservation-1",
    { visitDate: "2027-01-06", visitTime: "11:30" },
    "clinic-1",
    { role: "clinic", accountId: "account-1" },
  );

  assert.deepEqual(result, updated);
  assert.equal(calls[1].sql, "SELECT set_config('app.clinic_id', $1, true)");
  assert.deepEqual(calls[1].parameters, ["clinic-1"]);
  assert.match(calls[2].sql, /WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i);
  assert.deepEqual(calls[2].parameters, ["reservation-1", "clinic-1"]);
  assert.deepEqual(calls[3].parameters, ["2027-01-06", "11:30", "大腸"]);
  assert.deepEqual(calls[4].parameters, [previous.visit_date, previous.visit_time, "大腸"]);
  assert.deepEqual(calls[5].parameters, ["2027-01-06", "11:30", "reservation-1", "clinic-1"]);
  const event = calls.find(({ sql }) => /INSERT INTO reservation_events/i.test(sql));
  assert.deepEqual(event.parameters.slice(0, 5), ["reservation-1", "clinic-1", "rescheduled", "clinic", "account-1"]);
  assert.deepEqual(JSON.parse(event.parameters[5]), { visitDate: "2027-01-02", visitTime: "09:30" });
  assert.deepEqual(JSON.parse(event.parameters[6]), { visitDate: "2027-01-06", visitTime: "11:30" });
  const printJob = calls.find(({ sql }) => /INSERT INTO print_jobs/i.test(sql));
  assert.ok(printJob, "clinic reschedule creates a durable hospital print job");
  assert.deepEqual(printJob.parameters, ["clinic-1", "reservation-1", 74]);
  assert.match(printJob.sql, /clinic_id, reservation_id, reservation_event_id/i);
});

test("clinic reschedule leaves cancelled or missing reservations unchanged", async (t) => {
  for (const [name, previous] of [
    ["missing", null],
    ["cancelled", { id: "reservation-1", clinic_id: "clinic-1", status: "cancelled" }],
  ]) await t.test(name, async () => {
    const calls = [];
    const client = {
      async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (/SELECT \* FROM reservations WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i.test(sql)) {
          return { rows: previous ? [previous] : [] };
        }
        return { rows: [] };
      },
      release() {},
    };
    const repository = createSqlReservationRepository({ async connect() { return client; } });

    const result = await repository.rescheduleForClinic(
      "reservation-1", { visitDate: "2027-01-06", visitTime: "11:30" }, "clinic-1",
    );

    assert.equal(result, null);
    assert.equal(calls.some(({ sql }) => /UPDATE reservation_slots|UPDATE reservations|INSERT INTO reservation_events/i.test(sql)), false);
  });
});

test("clinic reschedule returns unchanged reservations without moving slot counts or writing history", async () => {
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed", referral_category: "大腸",
    visit_date: new Date("2027-01-02T00:00:00.000Z"), visit_time: "09:30:00",
  };
  const calls = [];
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      return { rows: [] };
    },
    release() {},
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  assert.equal(await repository.rescheduleForClinic(
    "reservation-1", { visitDate: "2027-01-02", visitTime: "09:30" }, "clinic-1",
  ), previous);
  assert.equal(calls.some(({ sql }) => /UPDATE reservation_slots|UPDATE reservations|INSERT INTO reservation_events|INSERT INTO print_jobs/i.test(sql)), false);
});

test("clinic reschedule rolls back slot and reservation changes when history cannot be written", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed", referral_category: "大腸",
    visit_date: "2027-01-02", visit_time: "09:30:00",
  };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations SET visit_date/i.test(sql)) return { rows: [{ ...previous, visit_date: "2027-01-06", visit_time: "11:30:00" }] };
      if (/INSERT INTO reservation_events/i.test(sql)) throw new Error("history insert failed");
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  await assert.rejects(
    repository.rescheduleForClinic("reservation-1", { visitDate: "2027-01-06", visitTime: "11:30" }, "clinic-1"),
    /history insert failed/,
  );
  assert.equal(calls.at(-2).sql, "ROLLBACK");
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("clinic reschedule rolls back when the durable print job cannot be queued", async () => {
  const calls = [];
  const previous = {
    id: "reservation-1", clinic_id: "clinic-1", status: "confirmed", referral_category: "大腸",
    visit_date: "2027-01-02", visit_time: "09:30:00",
  };
  const client = {
    async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (/SELECT \* FROM reservations WHERE id = \$1 AND clinic_id = \$2 FOR UPDATE/i.test(sql)) return { rows: [previous] };
      if (/UPDATE reservation_slots[\s\S]*reserved_count = reserved_count \+ 1/i.test(sql)) return { rows: [{}] };
      if (/UPDATE reservations SET visit_date/i.test(sql)) return { rows: [{ ...previous, visit_date: "2027-01-06", visit_time: "11:30:00" }] };
      if (/INSERT INTO reservation_events/i.test(sql)) return { rows: [{ id: 74 }] };
      if (/INSERT INTO print_jobs/i.test(sql)) throw new Error("print queue insert failed");
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
  };
  const repository = createSqlReservationRepository({ async connect() { return client; } });

  await assert.rejects(
    repository.rescheduleForClinic("reservation-1", { visitDate: "2027-01-06", visitTime: "11:30" }, "clinic-1"),
    /print queue insert failed/,
  );
  assert.equal(calls.at(-2).sql, "ROLLBACK");
  assert.equal(calls.at(-1).sql, "RELEASE");
});
