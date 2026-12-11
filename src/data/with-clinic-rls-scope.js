async function withClinicRlsScope(pool, clinicId, operation) {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("SELECT set_config('app.clinic_id', $1, true)", [clinicId]);
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Keep the original query error; releasing the client discards its failed transaction.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { withClinicRlsScope };
