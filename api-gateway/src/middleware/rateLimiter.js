/**
 * In-Memory Sliding Window Rate Limiter
 * Zero External Dependencies
 */
const rateLimitMap = new Map();

/**
 * @param {number} windowMs - Time window in milliseconds (e.g. 60000 = 1 minute)
 * @param {number} maxAttempts - Max allowed requests per window
 * @param {string} message - Error message on limit exceed
 */
const createRateLimiter = (windowMs = 60000, maxAttempts = 5, message = 'Too many attempts. Please try again after 1 minute.') => {
  return (req, res, next) => {
    // Get client IP address
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown-ip';
    const currentTime = Date.now();

    if (!rateLimitMap.has(clientIp)) {
      rateLimitMap.set(clientIp, []);
    }

    // Filter out timestamps outside the current window
    const requestTimestamps = rateLimitMap.get(clientIp).filter(
      timestamp => currentTime - timestamp < windowMs
    );

    if (requestTimestamps.length >= maxAttempts) {
      return res.status(429).json({
        status: 'TOO_MANY_REQUESTS',
        error: message,
        retryAfterSeconds: Math.ceil(windowMs / 1000)
      });
    }

    // Record current attempt
    requestTimestamps.push(currentTime);
    rateLimitMap.set(clientIp, requestTimestamps);

    next();
  };
};

// Strict Limiter for Login (5 attempts per minute)
const loginLimiter = createRateLimiter(60000, 5, 'Too many login attempts. Please wait 1 minute before trying again.');

// Moderate Limiter for Register (3 accounts per minute per IP)
const registerLimiter = createRateLimiter(60000, 3, 'Too many registration requests. Please slow down.');


// ============================================================================
//  AUTOMATIC MEMORY CLEANUP (Prevents Memory Leak)
// Har 10 minute mein chalega aur inactive IPs ko Map se delete karega
// ============================================================================
setInterval(() => {
  const now = Date.now();
  for (const [ip, timestamps] of rateLimitMap.entries()) {
    // Agar kisi IP ke saare timestamps 1 minute (60000ms) se puraane ho chuke hain:
    const activeTimestamps = timestamps.filter(t => now - t < 60000);
    
    if (activeTimestamps.length === 0) {
      rateLimitMap.delete(ip); // Memory se completely delete karo!
    } else {
      rateLimitMap.set(ip, activeTimestamps);
    }
  }
}, 10 * 60 * 1000); // Har 10 minute mein ek baar safaai

module.exports = {
  loginLimiter,
  registerLimiter
};