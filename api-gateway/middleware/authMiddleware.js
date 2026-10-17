const jwt = require('jsonwebtoken');

/**
 * Middleware: Verify JWT Bearer Token
 * Protects routes from unauthenticated access.
 */
const verifyToken = (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];

    // 1. Check if Authorization header exists
    if (!authHeader) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Access denied: No authorization token provided'
      });
    }

    // 2. Format check: "Bearer <token>"
    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Invalid token format. Expected: Bearer <token>'
      });
    }

    const token = parts[1];

    // 3. Verify token with secret key
    const secret = process.env.JWT_SECRET || 'super_secret_aeromro_key_2026';
    const decoded = jwt.verify(token, secret);

    // 4. Attach decoded payload to request
    req.user = {
      userId: decoded.userId,
      email: decoded.email,
      role: decoded.role
    };

    // All good, proceed to next handler/service
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Session expired: Please log in again'
      });
    }

    return res.status(401).json({
      status: 'UNAUTHORIZED',
      error: 'Invalid or corrupted authorization token'
    });
  }
};

module.exports = { verifyToken };