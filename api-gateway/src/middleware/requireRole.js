
/**
 * Middleware factory: Restrict access by user role.
 * Must run after verifyToken.
 *
 * Example:
 * router.get('/admin', verifyToken, requireRole(['ADMIN']), handler);
 */
const requireRole = (allowedRoles = []) => {
  return (req, res, next) => {
    // Ensure authentication middleware has run first.
    if (!req.user) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Authentication required',
      });
    }

    // Validate the role against the allowed roles.
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        error: 'You do not have permission to access this resource',
      });
    }

    next();
  };
};

module.exports = { requireRole };
