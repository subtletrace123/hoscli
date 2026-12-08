const assert = require("node:assert/strict");
const test = require("node:test");

const {
  findClinicData,
  findClinicDataForSession,
  findClinicDataForRequest,
} = require("../src/data/find-clinic-data");
const { authenticateClinic } = require("../src/auth/authenticate-clinic");
const { createInMemoryLoginFixture } = require("../src/in-memory-login-fixture");

test("医院ログインで生成したセッションから自院データだけを取得する", async () => {
  const fixture = await createInMemoryLoginFixture({
    account: {
      id: "account-1",
      loginId: "clinic-login",
      role: "clinic",
      clinicId: "clinic-1",
      passwordHash: "hash",
      status: "active",
    },
    password: "correct-password",
    now: new Date("2026-11-03T01:00:00.000Z"),
  });
  const session = await authenticateClinic(
    { loginId: "clinic-login", password: "correct-password" },
    fixture.dependencies,
  );

  const result = await findClinicDataForSession(session, {
    async list() {
      return [
        { id: "data-1", clinicId: "clinic-1" },
        { id: "data-2", clinicId: "clinic-2" },
      ];
    },
  });

  assert.deepEqual(result, [{ id: "data-1", clinicId: "clinic-1" }]);
});

test("同じ医院セッションでは他院データを取得できない", async () => {
  const session = {
    role: "clinic",
    clinicId: "clinic-1",
  };

  const result = await findClinicDataForSession(session, {
    async list() {
      return [{ id: "data-2", clinicId: "clinic-2" }];
    },
  });

  assert.deepEqual(result, []);
});

test("医院以外のセッションから医院データを取得できない", async () => {
  await assert.rejects(
    findClinicDataForSession(
      { role: "hospital_staff", clinicId: "clinic-1" },
      { async list() { return []; } },
    ),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
});

test("リクエストで他院の医院IDを指定した場合は拒否する", async () => {
  await assert.rejects(
    findClinicDataForRequest(
      { role: "clinic", clinicId: "clinic-1" },
      { clinicId: "clinic-2" },
      { async list() { return []; } },
    ),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );
});

test("他院のリクエスト医院IDはSQLリポジトリへ渡さない", async () => {
  let repositoryCalled = false;

  await assert.rejects(
    findClinicDataForRequest(
      { role: "clinic", clinicId: "clinic-1" },
      { clinicId: "clinic-2" },
      {
        async list() {
          repositoryCalled = true;
          return [];
        },
      },
    ),
    (error) => error.code === "FORBIDDEN" && error.status === 403,
  );

  assert.equal(repositoryCalled, false);
});

test("リクエストの医院IDが自院または未指定ならセッションの医院データを返す", async () => {
  const repository = {
    async list() {
      return [{ id: "data-1", clinicId: "clinic-1" }];
    },
  };
  const session = { role: "clinic", clinicId: "clinic-1" };

  assert.deepEqual(
    await findClinicDataForRequest(session, { clinicId: "clinic-1" }, repository),
    [{ id: "data-1", clinicId: "clinic-1" }],
  );
  assert.deepEqual(
    await findClinicDataForRequest(session, {}, repository),
    [{ id: "data-1", clinicId: "clinic-1" }],
  );
});

test("医院データ一覧のリポジトリにはセッションの医院IDを渡す", async () => {
  let receivedClinicId;
  await findClinicDataForSession(
    { role: "clinic", clinicId: "clinic-1" },
    {
      async list(clinicId) {
        receivedClinicId = clinicId;
        return [];
      },
    },
  );

  assert.equal(receivedClinicId, "clinic-1");
});

test("医院IDでデータを分離し自院データだけを返す", async () => {
  const rows = [
    { id: "data-1", clinicId: "clinic-1" },
    { id: "data-2", clinicId: "clinic-2" },
  ];
  const result = await findClinicData("clinic-1", {
    async list() { return rows; },
  });

  assert.deepEqual(result, [{ id: "data-1", clinicId: "clinic-1" }]);
});

test("対象医院のデータがない場合は空配列を返す", async () => {
  const result = await findClinicData("clinic-9", {
    async list() { return [{ id: "data-1", clinicId: "clinic-1" }]; },
  });

  assert.deepEqual(result, []);
});
