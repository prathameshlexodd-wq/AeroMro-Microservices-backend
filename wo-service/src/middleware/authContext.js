/**
 * Downstream Auth Context Middleware
 * Extracts identity headers injected by the API Gateway
 */
const authContext = (req, res, next) => {
  const userId = req.headers['x-user-id'];
  const userRole = req.headers['x-user-role'];

  // Agar request ke sath Gateway ke headers hain toh attach karo
  if (userId && userRole) {
    req.user = {
      id: userId,
      role: userRole
    };
  } else {
    // Local development ya testing ke liye fallback (optional)
    req.user = null;
  }

  next();
};

/**
 * Role Authorization Guard
 * @param {Array<string>} allowedRoles e.g. ['ADMIN', 'MANAGER', 'QA_OFFICER']
 */
const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized: Missing user authentication context from Gateway'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: Role '${req.user.role}' is not allowed to perform this action`
      });
    }

    next();
  };
};

module.exports = {
  authContext,
  requireRole
};