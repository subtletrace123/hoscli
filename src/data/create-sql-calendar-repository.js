const { queryOne } = require("./query-one");

const HOSPITAL_CLOSED_DATE_QUERY = `
  SELECT calendar_date
  FROM calendar_exceptions
  WHERE calendar_date = $1 AND exception_type = 'hospital_closed'
`;

const LIST_HOSPITAL_CLOSURES_QUERY = `
  SELECT calendar_date, reason, created_at
  FROM calendar_exceptions
  WHERE exception_type = 'hospital_closed'
  ORDER BY calendar_date
`;

async function withTransaction(db, operation) {
  const client = typeof db.connect === "function" ? await db.connect() : db;
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    if (client !== db) client.release();
  }
}

function toClosure(row) {
  return {
    calendarDate: row.calendar_date instanceof Date
      ? row.calendar_date.toISOString().slice(0, 10)
      : String(row.calendar_date).slice(0, 10),
    reason: row.reason,
    createdAt: row.created_at,
  };
}

function createSqlCalendarRepository(db) {
  return {
    async isHospitalClosed(calendarDate) {
      return (await queryOne(db, HOSPITAL_CLOSED_DATE_QUERY, [calendarDate])) !== null;
    },
    async listHospitalClosures() {
      const result = await db.query(LIST_HOSPITAL_CLOSURES_QUERY, []);
      return result.rows.map(toClosure);
    },
    async addHospitalClosure(calendarDate, reason, actor, createdAt) {
      return withTransaction(db, async (client) => {
        await client.query("SELECT set_config('app.actor_role', $1, true)", [actor.role]);
        const result = await client.query(
          `INSERT INTO calendar_exceptions (calendar_date, exception_type, reason, created_at)
           VALUES ($1, 'hospital_closed', $2, $3)
           ON CONFLICT (calendar_date) DO NOTHING
           RETURNING calendar_date, reason, created_at`,
          [calendarDate, reason, createdAt],
        );
        if (result.rows.length === 0) return null;
        await client.query(
          `INSERT INTO audit_logs (event_type, account_id, created_at, details)
           VALUES ('hospital_calendar_closure_created', $1, $2, $3::jsonb)`,
          [actor.accountId, createdAt, JSON.stringify({ role: actor.role, calendarDate, reason })],
        );
        return toClosure(result.rows[0]);
      });
    },
    async removeHospitalClosure(calendarDate, actor, createdAt) {
      return withTransaction(db, async (client) => {
        await client.query("SELECT set_config('app.actor_role', $1, true)", [actor.role]);
        const result = await client.query(
          `DELETE FROM calendar_exceptions
           WHERE calendar_date = $1 AND exception_type = 'hospital_closed'
           RETURNING calendar_date, reason, created_at`,
          [calendarDate],
        );
        if (result.rows.length === 0) return null;
        await client.query(
          `INSERT INTO audit_logs (event_type, account_id, created_at, details)
           VALUES ('hospital_calendar_closure_removed', $1, $2, $3::jsonb)`,
          [actor.accountId, createdAt, JSON.stringify({ role: actor.role, calendarDate })],
        );
        return toClosure(result.rows[0]);
      });
    },
  };
}

module.exports = { createSqlCalendarRepository, HOSPITAL_CLOSED_DATE_QUERY, LIST_HOSPITAL_CLOSURES_QUERY };
