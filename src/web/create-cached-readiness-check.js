function createCachedReadinessCheck(check, { cacheDurationMs = 1000, now = Date.now } = {}) {
  let cachedResult;
  let cacheExpiresAt = 0;
  let pendingCheck = null;

  return async function checkReadiness() {
    if (pendingCheck) return pendingCheck;
    if (cachedResult !== undefined && now() < cacheExpiresAt) return cachedResult;

    pendingCheck = Promise.resolve()
      .then(check)
      .then((isReady) => isReady === true)
      .catch(() => false);

    try {
      cachedResult = await pendingCheck;
      cacheExpiresAt = now() + cacheDurationMs;
      return cachedResult;
    } finally {
      pendingCheck = null;
    }
  };
}

module.exports = { createCachedReadinessCheck };
