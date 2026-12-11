function createQueryPool(queryDatabase) {
  return {
    async connect() {
      return {
        async query(sql, parameters) {
          if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || /set_config\('app\.clinic_id'/.test(sql)) {
            return { rows: [] };
          }
          return queryDatabase.query(sql, parameters);
        },
        release() {},
      };
    },
  };
}

module.exports = { createQueryPool };
