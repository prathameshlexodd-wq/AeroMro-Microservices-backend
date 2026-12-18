/**
 * In-Memory Sliding Window Rate Limiter
 * Zero External Dependencies
 */
const MAX_STORE_SIZE = 10000;
const MIN_CLEANUP_INTERVAL_MS = 60 * 1000;
const MAX_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown-ip';
}

/**
 * @param {number} windowMs - Time window in milliseconds (positive integer)
 * @param {number} maxAttempts - Max allowed requests per window (positive integer)
 * @param {string} message - Error message on limit exceed
 */
const createRateLimiter = (
  windowMs = 60000,
  maxAttempts = 5,
  message = 'Too many attempts. Please try again after 1 minute.'
) => {
  if (!Number.isInteger(windowMs) || windowMs <= 0) {
    throw new TypeError('Rate limiter windowMs must be a positive integer.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new TypeError('Rate limiter maxAttempts must be a positive integer.');
  }
  if (typeof message !== 'string' || !message.trim()) {
    throw new TypeError('Rate limiter message must be a non-empty string.');
  }

  const store = new Map();

  const pruneExpired = (now) => {
    for (const [ip, timestamps] of store.entries()) {
      const activeTimestamps = timestamps.filter((t) => now - t < windowMs);
      if (activeTimestamps.length === 0) {
        store.delete(ip);
      } else if (activeTimestamps.length !== timestamps.length) {
        store.set(ip, activeTimestamps);
      }
    }
  };

  const cleanupIntervalMs = Math.min(
    Math.max(windowMs, MIN_CLEANUP_INTERVAL_MS),
    MAX_CLEANUP_INTERVAL_MS
  );

  const cleanupTimer = setInterval(() => {
    pruneExpired(Date.now());
  }, cleanupIntervalMs);

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  return (req, res, next) => {
    const clientIp = getClientIp(req);
    const currentTime = Date.now();

    const existing = store.get(clientIp) || [];
    const requestTimestamps = existing.filter(
      (timestamp) => currentTime - timestamp < windowMs
    );

    if (requestTimestamps.length >= maxAttempts) {
      const oldestTimestamp = requestTimestamps[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestTimestamp + windowMs - currentTime) / 1000)
      );

      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        status: 'TOO_MANY_REQUESTS',
        error: message,
        retryAfterSeconds
      });
    }

    if (!store.has(clientIp) && store.size >= MAX_STORE_SIZE) {
      pruneExpired(currentTime);
      if (store.size >= MAX_STORE_SIZE) {
        const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
        res.set('Retry-After', String(retryAfterSeconds));
        return res.status(429).json({
          status: 'TOO_MANY_REQUESTS',
          error: 'Service is experiencing high traffic. Please try again shortly.',
          retryAfterSeconds
        });
      }
    }

    requestTimestamps.push(currentTime);
    store.set(clientIp, requestTimestamps);

    return next();
  };
};

// Strict Limiter for Login (5 attempts per minute)
const loginLimiter = createRateLimiter(
  60000,
  5,
  'Too many login attempts. Please wait 1 minute before trying again.'
);

// Moderate Limiter for Register (3 accounts per minute per IP)
const registerLimiter = createRateLimiter(
  60000,
  3,
  'Too many registration requests. Please slow down.'
);

// Limiter for Token Refresh (20 requests per minute per IP)
const refreshLimiter = createRateLimiter(
  60000,
  20,
  'Too many token refresh requests. Please slow down.'
);

module.exports = {
  createRateLimiter,
  loginLimiter,
  registerLimiter,
  refreshLimiter
};