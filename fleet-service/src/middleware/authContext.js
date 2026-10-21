/**
 * Downstream Auth Context Middleware (Fleet Service)
 * Extracts identity headers securely injected by the API Gateway
 */
const authContext = (req, res, next) => {
  const userId = req.headers['x-user-id'];
  const userRole = req.headers['x-user-role'];
  const userEmail = req.headers['x-user-email'];

  // Agar Gateway se identity headers aayi hain
  if (userId && userRole) {
    req.user = {
      id: userId,
      role: userRole.toUpperCase(),
      email: userEmail || null,
      isGatewayAuthenticated: true
    };
  } else {
    // Agar direct call aayi bina Gateway ke
    req.user = null;
  }

  next();
};

/**
 * Authentication Enforcer Guard
 * Rejects any request that didn't pass through API Gateway
 */
const requireAuth = (req, res, next) => {
  if (!req.user || !req.user.isGatewayAuthenticated) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      error: 'Access denied: Request must originate from authenticated API Gateway'
    });
  }
  next();
};

/**
 * Role-Based Access Control Guard
 * @param {Array<string>} allowedRoles e.g. ['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER']
 */
const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    // Pehle authenticated hona zaroori hai
    if (!req.user || !req.user.isGatewayAuthenticated) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Access denied: Missing authentication context'
      });
    }

    // Role check
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        error: `Forbidden: Role '${req.user.role}' is not authorized for this resource. Required roles: [${allowedRoles.join(', ')}]`
      });
    }

    next();
  };
};

module.exports = {
  authContext,
  requireAuth,
  requireRole
};