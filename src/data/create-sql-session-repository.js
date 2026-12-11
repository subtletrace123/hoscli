const { queryOne } = require("./query-one");

const SAVE_SESSION_QUERY = `
  INSERT INTO sessions (id, account_id, access, authenticated_at, expires_at)
  VALUES ($1, $2, $3, $4, $5)
`;

const FIND_SESSION_BY_ID_QUERY = `
  SELECT
    sessions.id,
    sessions.account_id,
    accounts.role,
    accounts.clinic_id,
    sessions.access,
    sessions.authenticated_at,
    sessions.expires_at,
    sessions.revoked_at
  FROM sessions
  JOIN accounts ON accounts.id = sessions.account_id
  WHERE sessions.id = $1
`;

const REVOKE_SESSION_QUERY = `
  UPDATE sessions
  SET revoked_at = COALESCE(revoked_at, $1)
  WHERE id = $2
`;

function createSqlSessionRepository(db) {
  return {
    async save(session) {
      await db.query(SAVE_SESSION_QUERY, [
        session.id,
        session.accountId,
        session.access ?? null,
        session.authenticatedAt,
        session.expiresAt,
      ]);
    },
    async findById(id) {
      const row = await queryOne(db, FIND_SESSION_BY_ID_QUERY, [id]);
      if (!row) return null;
      return {
        id: row.id,
        accountId: row.account_id,
        role: row.role,
        clinicId: row.clinic_id,
        access: row.access,
        authenticatedAt: row.authenticated_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
      };
    },
    async revoke(id, revokedAt) {
      await db.query(REVOKE_SESSION_QUERY, [revokedAt, id]);
    },
  };
}

module.exports = { createSqlSessionRepository };
