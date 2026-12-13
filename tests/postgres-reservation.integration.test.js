const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

const { createPostgresPool } = require("../src/data/create-postgres-pool");
const { createSqlReservationRepository } = require("../src/data/create-sql-reservation-repository");
const { runPostgresMigrations } = require("../src/data/run-postgres-migrations");

test("PostgreSQL migrations and reservation repository work with real clinic isolation", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const pool = createPostgresPool();
  const clinicIds = [randomUUID(), randomUUID()];

  try {
    const migrationDirectory = path.join(__dirname, "..", "migrations");
    await runPostgresMigrations(pool, migrationDirectory);
    assert.deepEqual(await runPostgresMigrations(pool, migrationDirectory), []);

    await pool.query(
      "INSERT INTO clinics (id, name) VALUES ($1, $2), ($3, $4)",
      [clinicIds[0], "Synthetic Clinic A", clinicIds[1], "Synthetic Clinic B"],
    );

    const repository = createSqlReservationRepository(pool);
    const reservationInput = {
      patientName: "Synthetic Patient",
      birthDate: "1985-03-14",
      phoneNumber: null,
      referralCategory: "general",
      visitDate: "2027-02-10",
      visitTime: "09:30",
    };
    const created = await Promise.all(
      Array.from({ length: 5 }, () => repository.create(reservationInput, clinicIds[0])),
    );

    assert.deepEqual(
      created.map((reservation) => reservation.reservation_number).sort(),
      ["R-000001", "R-000002", "R-000003", "R-000004", "R-000005"],
    );
    assert.equal((await repository.list(clinicIds[0])).length, 5);
    assert.deepEqual(await repository.list(clinicIds[1]), []);
    assert.equal(await repository.findById(created[0].id, clinicIds[1]), null);
  } finally {
    await pool.query("DELETE FROM reservation_events WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM reservations WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM clinic_reservation_counters WHERE clinic_id = ANY($1::uuid[])", [clinicIds]);
    await pool.query("DELETE FROM clinics WHERE id = ANY($1::uuid[])", [clinicIds]);
    await pool.end();
  }
});
