/**
 * Downstream Auth Context Middleware (Fleet Service)
 * Extracts identity headers securely injected by the API Gateway
 * Validates internal service secret to prevent Header Spoofing attacks
 */
const authContext = (req, res, next) => {
  const internalSecret = req.headers['x-internal-secret'];
  const expectedSecret = process.env.INTERNAL_SERVICE_SECRET;

    // to avoid depedancy on hard coded secret key 
  if (!expectedSecret) {
    console.error('[Fleet Service Security Error]: INTERNAL_SERVICE_SECRET is missing from environment!');
    req.user = null;
    return next();
  }

  // Verify that the request genuinely originated from the API Gateway
  const isTrustedGateway = Boolean(internalSecret && internalSecret === expectedSecret);

  const userId = req.headers['x-user-id'];
  const userRole = req.headers['x-user-role'];
  const userEmail = req.headers['x-user-email'];

  // Anti-Spoofing: Only trust identity headers if the internal secret is verified!
  if (isTrustedGateway && userId && userRole) {
    req.user = {
      id: userId,
      role: userRole.toUpperCase(),
      email: userEmail || null,
      isGatewayAuthenticated: true
    };
  } else {
    // Untrusted direct call or missing gateway signature
    req.user = null;
  }

  next();
};

/**
 * Authentication Enforcer Guard
 * Rejects any request that didn't pass through API Gateway with a valid signature
 */
const requireAuth = (req, res, next) => {
  if (!req.user || !req.user.isGatewayAuthenticated) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      error: 'Access denied: Request must originate from authenticated API Gateway with valid internal signature'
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
        error: 'Access denied: Missing or untrusted authentication context'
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
