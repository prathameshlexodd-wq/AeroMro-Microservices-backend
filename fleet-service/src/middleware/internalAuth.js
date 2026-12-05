const crypto = require('crypto');

const ALLOWED_INTERNAL_CALLERS = new Set(['wo-service']);

function safeCompareStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Strict Internal Service-to-Service Guard for /api/internal/* routes
 */
function requireInternalService(req, res, next) {
  const expectedSecret = process.env.INTERNAL_SERVICE_SECRET;
  if (typeof expectedSecret !== 'string' || !expectedSecret.trim()) {
    console.error('❌ [InternalAuth] INTERNAL_SERVICE_SECRET is not configured.');
    return res.status(500).json({
      status: 'CONFIG_ERROR',
      error: 'Internal service authentication is not configured.'
    });
  }

  const incomingSecret = req.headers['x-internal-secret'];
  const callerService = req.headers['x-caller-service'];
  const callerRole = req.headers['x-user-role'];

  if (
    typeof incomingSecret !== 'string' ||
    !safeCompareStrings(incomingSecret.trim(), expectedSecret.trim())
  ) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      error: 'Invalid or missing internal service secret.'
    });
  }

  if (
    typeof callerService !== 'string' ||
    !ALLOWED_INTERNAL_CALLERS.has(callerService.trim())
  ) {
    return res.status(403).json({
      status: 'FORBIDDEN',
      error: 'Caller service is not authorized for internal fleet operations.'
    });
  }

  if (typeof callerRole !== 'string' || callerRole.trim().toUpperCase() !== 'SYSTEM') {
    return res.status(403).json({
      status: 'FORBIDDEN',
      error: 'Internal endpoint requires SYSTEM service role.'
    });
  }

  req.internalCaller = {
    service: callerService.trim(),
    userId: typeof req.headers['x-user-id'] === 'string' ? req.headers['x-user-id'].trim() : 'system'
  };

  next();
}

module.exports = {
  requireInternalService
};