const assert = require("node:assert/strict");
const test = require("node:test");

const { createClinicNotificationsHandler } = require("../src/web/create-clinic-notifications-handler");

const NOTIFICATION_ID = "0fb74f7e-9b62-4629-970f-baa33944f85b";

test("clinic can list notifications only for the session clinic", async () => {
  const calls = [];
  const notifications = [{ id: NOTIFICATION_ID, clinic_id: "clinic-1", notification_type: "reservation_cancelled" }];
  const handler = createClinicNotificationsHandler({
    repository: { async listForClinic(...args) { calls.push(args); return notifications; } },
  });

  const response = await handler({
    method: "GET", session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" }, clinicId: "clinic-2",
  });

  assert.deepEqual(response, { status: 200, body: { notifications } });
  assert.deepEqual(calls, [["clinic-1"]]);
});

test("clinic can acknowledge its notification using the session clinic", async () => {
  const calls = [];
  const notification = { id: NOTIFICATION_ID, clinic_id: "clinic-1", acknowledged_at: "2027-01-10T01:00:00.000Z" };
  const handler = createClinicNotificationsHandler({
    repository: { async acknowledgeForClinic(...args) { calls.push(args); return notification; } },
  });

  const response = await handler({
    method: "PATCH", notificationId: NOTIFICATION_ID,
    session: { accountId: "account-1", role: "clinic", clinicId: "clinic-1" },
    body: { status: "acknowledged" },
  });

  assert.deepEqual(response, { status: 200, body: { notification } });
  assert.deepEqual(calls, [[NOTIFICATION_ID, "clinic-1"]]);
});

test("clinic cannot acknowledge another clinic notification or malformed input", async (t) => {
  for (const [name, notificationId, body, expectedStatus] of [
    ["other clinic", NOTIFICATION_ID, { status: "acknowledged" }, 404],
    ["malformed ID", "not-a-uuid", { status: "acknowledged" }, 404],
    ["unsupported status", NOTIFICATION_ID, { status: "read" }, 400],
    ["extra fields", NOTIFICATION_ID, { status: "acknowledged", clinicId: "clinic-2" }, 400],
  ]) await t.test(name, async () => {
    let called = false;
    const handler = createClinicNotificationsHandler({
      repository: { async acknowledgeForClinic() { called = true; return null; } },
    });
    await assert.rejects(
      handler({ method: "PATCH", notificationId, session: { role: "clinic", clinicId: "clinic-1" }, body }),
      (error) => error.status === expectedStatus,
    );
    assert.equal(called, expectedStatus === 404 && name === "other clinic");
  });
});

test("non-clinic roles cannot access clinic notifications", async () => {
  let called = false;
  const handler = createClinicNotificationsHandler({
    repository: { async listForClinic() { called = true; return []; } },
  });

  await assert.rejects(
    handler({ method: "GET", session: { accountId: "staff-1", role: "hospital_staff" } }),
    (error) => error.status === 403 && error.code === "FORBIDDEN",
  );
  assert.equal(called, false);
});
