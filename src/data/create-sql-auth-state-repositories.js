const {
  advanceLoginFailureState,
  createLoginFailureState,
} = require("../auth/login-failure-policy");
const { sanitizeAuditEvent } = require("../auth/sanitize-audit-event");
const { queryOne } = require("./query-one");

const LOGIN_FAILURE_STATE_BY_ACCOUNT_QUERY = `
  SELECT consecutive_failures, restriction_stage, blocked_until, last_failed_at
  FROM login_failure_states
  WHERE account_id = $1
`;

const SAVE_LOGIN_FAILURE_STATE_QUERY = `
  INSERT INTO login_failure_states (
    account_id, consecutive_failures, restriction_stage, blocked_until, last_failed_at
  )
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (account_id) DO UPDATE SET
    consecutive_failures = EXCLUDED.consecutive_failures,
    restriction_stage = EXCLUDED.restriction_stage,
    blocked_until = EXCLUDED.blocked_until,
    last_failed_at = EXCLUDED.last_failed_at
`;

const INSERT_AUDIT_EVENT_QUERY = `
  INSERT INTO audit_logs (event_type, account_id, clinic_id, created_at, details)
  VALUES ($1, $2, $3, $4, $5::jsonb)
`;

function mapLoginFailureState(row) {
  if (!row) return null;
  return {
    consecutiveFailures: row.consecutive_failures,
    restrictionStage: row.restriction_stage,
    blockedUntil: row.blocked_until,
    lastFailedAt: row.last_failed_at,
  };
}

function loginFailureParameters(accountId, state) {
  return [
    accountId,
    state.consecutiveFailures,
    state.restrictionStage,
    state.blockedUntil,
    state.lastFailedAt,
  ];
}

function createSqlLoginFailureStateRepository(db) {
  return {
    async findByAccountId(accountId) {
      const row = await queryOne(db, LOGIN_FAILURE_STATE_BY_ACCOUNT_QUERY, [accountId]);
      return mapLoginFailureState(row);
    },
    async save(accountId, state) {
      await db.query(SAVE_LOGIN_FAILURE_STATE_QUERY, loginFailureParameters(accountId, state));
    },
    async registerFailure(accountId, failedAt, observationPeriodMs) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "INSERT INTO login_failure_states (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING",
          [accountId],
        );
        const row = await queryOne(client, `${LOGIN_FAILURE_STATE_BY_ACCOUNT_QUERY} FOR UPDATE`, [accountId]);
        const previousState = mapLoginFailureState(row) ?? createLoginFailureState();
        const state = advanceLoginFailureState({
          state: previousState,
          failedAt,
          observationPeriodMs,
        });
        await client.query(SAVE_LOGIN_FAILURE_STATE_QUERY, loginFailureParameters(accountId, state));
        await client.query("COMMIT");
        return { previousState, state };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function createSqlAuditEventRepository(db) {
  return {
    async save(event) {
      const sanitized = sanitizeAuditEvent(event);
      const {
        eventType,
        accountId = null,
        clinicId = null,
        createdAt,
        ...details
      } = sanitized;
      await db.query(INSERT_AUDIT_EVENT_QUERY, [
        eventType,
        accountId,
        clinicId,
        createdAt,
        JSON.stringify(details),
      ]);
    },
  };
}

module.exports = {
  createSqlAuditEventRepository,
  createSqlLoginFailureStateRepository,
};
