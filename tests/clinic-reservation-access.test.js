const assert = require("node:assert/strict");
const test = require("node:test");

const {
  getClinicReservation,
  updateClinicReservation,
} = require("../src/data/clinic-reservation-access");

const SESSION = { accountId: "account-1", role: "clinic", clinicId: "clinic-1" };

test("医院セッションで他院の予約IDを指定した取得は拒否する", async () => {
  await assert.rejects(
    getClinicReservation(SESSION, "reservation-2", {
      async findById() {
        return { id: "reservation-2", clinicId: "clinic-2" };
      },
    }),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
});

test("医院セッションで他院の予約IDを指定した更新は拒否し更新しない", async () => {
  let updateCalled = false;
  await assert.rejects(
    updateClinicReservation(SESSION, "reservation-2", { status: "cancelled" }, {
      async findById() {
        return { id: "reservation-2", clinicId: "clinic-2" };
      },
      async update() {
        updateCalled = true;
      },
    }),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
  assert.equal(updateCalled, false);
});

test("医院セッションで自院の予約を取得・更新できる", async () => {
  const reservation = { id: "reservation-1", clinicId: "clinic-1" };
  let updateArgs;
  let findClinicId;
  const repository = {
    async findById(id, clinicId) {
      assert.equal(id, "reservation-1");
      findClinicId = clinicId;
      return reservation;
    },
    async update(...args) {
      updateArgs = args;
      return { ...reservation, status: "changed" };
    },
  };

  assert.equal(await getClinicReservation(SESSION, "reservation-1", repository), reservation);
  assert.deepEqual(
    await updateClinicReservation(SESSION, "reservation-1", { status: "changed" }, repository),
    { ...reservation, status: "changed" },
  );
  assert.deepEqual(updateArgs, ["reservation-1", { status: "changed" }, "clinic-1", { role: "clinic", accountId: "account-1" }]);
  assert.equal(findClinicId, "clinic-1");
});

test("存在しない予約IDは取得・更新せずnullを返す", async () => {
  let updateCalled = false;
  const repository = {
    async findById() { return null; },
    async update() { updateCalled = true; },
  };

  assert.equal(await getClinicReservation(SESSION, "missing", repository), null);
  assert.equal(
    await updateClinicReservation(SESSION, "missing", { status: "changed" }, repository),
    null,
  );
  assert.equal(updateCalled, false);
});
