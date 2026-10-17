
const jwt = require("jsonwebtoken");

/**
 * Verify JWT Bearer Token.
 * Requires JWT_SECRET to be configured in the environment.
 */
const verifyToken = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({
      status: "UNAUTHORIZED",
      error: "Access denied: No authorization token provided",
    });
  }

  const parts = authHeader.split(" ");

  if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
    return res.status(401).json({
      status: "UNAUTHORIZED",
      error: "Invalid token format. Expected: Bearer <token>",
    });
  }

  const secret = process.env.JWT_SECRET;

  // Fail closed if the secret is not configured.
  if (!secret) {
    console.error("JWT_SECRET is not configured");
    return res.status(500).json({
      status: "INTERNAL_SERVER_ERROR",
      error: "Authentication service is not configured",
    });
  }

  try {
    const decoded = jwt.verify(parts[1], secret, {
      algorithms: ["HS256"],
    });

    if (
      !decoded ||
      typeof decoded.userId !== "string" ||
      typeof decoded.email !== "string" ||
      !["ADMIN", "MANAGER", "TECHNICIAN", "QA_OFFICER"].includes(decoded.role)
    ) {
      return res.status(401).json({
        status: "UNAUTHORIZED",
        error: "Invalid token payload",
      });
    }

    req.user = {
      userId: decoded.userId,
      email: decoded.email,
      role: decoded.role,
    };

    return next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        status: "UNAUTHORIZED",
        error: "Session expired: Please log in again",
      });
    }

    return res.status(401).json({
      status: "UNAUTHORIZED",
      error: "Invalid or corrupted authorization token",
    });
  }
};

module.exports = { verifyToken };
