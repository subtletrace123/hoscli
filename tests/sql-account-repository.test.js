const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createSqlAccountRepository,
} = require("../src/data/create-sql-account-repository");

test("モックDBでSQLアカウントリポジトリを検証する", async () => {
  let queryCall;
  const account = {
    id: "account-1",
    login_id: "clinic-1",
    clinic_id: "clinic-1",
    password_hash: "hashed-password",
    must_change_password: true,
  };
  const repository = createSqlAccountRepository({
    async query(sql, parameters) {
      queryCall = { sql, parameters };
      return { rows: [account] };
    },
  });

  const result = await repository.findByLoginId("clinic-1");

  assert.deepEqual(result, {
    id: "account-1",
    loginId: "clinic-1",
    clinicId: "clinic-1",
    passwordHash: "hashed-password",
    mustChangePassword: true,
  });
  assert.match(queryCall.sql, /\$1/);
  assert.deepEqual(queryCall.parameters, ["clinic-1"]);
});

test("SQLリポジトリは該当なしをnullで返す", async () => {
  const repository = createSqlAccountRepository({
    async query() { return { rows: [] }; },
  });

  assert.equal(await repository.findByLoginId("unknown"), null);
});

test("SQL account repository finds an account by its ID for session validation", async () => {
  let queryCall;
  const accountRow = { id: "account-1", status: "active", clinic_id: "clinic-1", password_changed_at: null };
  const repository = createSqlAccountRepository({
    async query(sql, parameters) {
      queryCall = { sql, parameters };
      return { rows: [accountRow] };
    },
  });

  assert.deepEqual(await repository.findById("account-1"), {
    id: "account-1",
    status: "active",
    clinicId: "clinic-1",
    passwordChangedAt: null,
  });
  assert.match(queryCall.sql, /SELECT \* FROM accounts WHERE id = \$1/i);
  assert.deepEqual(queryCall.parameters, ["account-1"]);
});

test("SQL account repository updates password state", async () => {
  let queryCall;
  const account = { id: "account-1", must_change_password: false };
  const changedAt = new Date("2026-11-29T12:00:00.000Z");
  const repository = createSqlAccountRepository({
    async query(sql, parameters) {
      queryCall = { sql, parameters };
      return { rows: [account] };
    },
  });

  const result = await repository.updatePassword("account-1", {
    passwordHash: "hashed-new-password",
    mustChangePassword: false,
    passwordChangedAt: changedAt,
  });

  assert.deepEqual(result, { id: "account-1", mustChangePassword: false });
  assert.match(queryCall.sql, /UPDATE\s+accounts/i);
  assert.match(queryCall.sql, /WHERE\s+id\s*=\s*\$4/i);
  assert.deepEqual(queryCall.parameters, [
    "hashed-new-password",
    false,
    changedAt,
    "account-1",
  ]);
});
