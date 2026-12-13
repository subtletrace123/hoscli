const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createSqlReservationRepository,
} = require("../src/data/create-sql-reservation-repository");
const { createQueryPool } = require("./helpers/create-query-pool");

test("予約一覧SQLは医院IDをプレースホルダーで絞り込む", async () => {
  const calls = [];
  const rows = [{ id: "reservation-1", clinicId: "clinic-1" }];
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows };
    },
  }));

  const result = await repository.list("clinic-1", { limit: 20, offset: 40 });

  assert.deepEqual(result, rows);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /WHERE\s+clinic_id\s*=\s*\$1[\s\S]*LIMIT\s+\$2\s+OFFSET\s+\$3/i);
  assert.deepEqual(calls[0].parameters, ["clinic-1", 20, 40]);
});

test("予約取得SQLは予約IDと医院IDをプレースホルダーで絞り込む", async () => {
  const calls = [];
  const row = { id: "reservation-1", clinicId: "clinic-1" };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [row] };
    },
  }));

  const result = await repository.findById("reservation-1", "clinic-1");

  assert.equal(result, row);
  assert.equal(calls.length, 1);
  assert.match(
    calls[0].sql,
    /WHERE\s+id\s*=\s*\$1\s+AND\s+clinic_id\s*=\s*\$2/i,
  );
  assert.deepEqual(calls[0].parameters, ["reservation-1", "clinic-1"]);
});

test("医院条件に一致する予約がなければnullを返す", async () => {
  const repository = createSqlReservationRepository(createQueryPool({
    async query() {
      return { rows: [] };
    },
  }));

  assert.equal(
    await repository.findById("reservation-from-another-clinic", "clinic-1"),
    null,
  );
});

test("予約更新SQLは予約IDと医院IDの両条件で更新する", async () => {
  const calls = [];
  const updated = { id: "reservation-1", clinicId: "clinic-1", status: "cancelled" };
  const repository = createSqlReservationRepository(createQueryPool({
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      return { rows: [updated] };
    },
  }));

  const result = await repository.update(
    "reservation-1",
    { status: "cancelled" },
    "clinic-1",
  );

  assert.equal(result, updated);
  assert.equal(calls.filter(({ sql }) => /UPDATE reservations/i.test(sql)).length, 1);
  assert.match(
    calls.find(({ sql }) => /UPDATE reservations/i.test(sql)).sql,
    /WHERE\s+id\s*=\s*\$2\s+AND\s+clinic_id\s*=\s*\$3/i,
  );
  assert.deepEqual(calls.find(({ sql }) => /UPDATE reservations/i.test(sql)).parameters, ["cancelled", "reservation-1", "clinic-1"]);
});

test("医院条件に一致しない予約更新はnullを返す", async () => {
  const repository = createSqlReservationRepository(createQueryPool({
    async query() {
      return { rows: [] };
    },
  }));

  assert.equal(
    await repository.update(
      "reservation-from-another-clinic",
      { status: "cancelled" },
      "clinic-1",
    ),
    null,
  );
});

test("他院予約IDの更新結果は0件として扱う", async () => {
  let updateResult;
  const repository = createSqlReservationRepository(createQueryPool({
    async query() {
      updateResult = { rows: [], rowCount: 0 };
      return updateResult;
    },
  }));

  const result = await repository.update(
    "reservation-from-another-clinic",
    { status: "cancelled" },
    "clinic-1",
  );

  assert.equal(updateResult.rowCount, 0);
  assert.equal(result, null);
});
