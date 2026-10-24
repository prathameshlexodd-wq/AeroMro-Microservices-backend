/**
 * Forward identity from the verified JWT.
 * Must run after verifyToken.
 */
const forwardIdentity = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      status: "UNAUTHORIZED",
      error: "Authenticated user identity is required",
    });
  }

  // Remove any identity or internal secret headers supplied by the client
  delete req.headers["x-user-id"];
  delete req.headers["x-user-role"];
  delete req.headers["x-internal-secret"];

  // Set identity and internal signature only from verified context
  req.headers["x-user-id"] = req.user.userId;
  req.headers["x-user-role"] = req.user.role;
  req.headers["x-internal-secret"] = process.env.INTERNAL_SERVICE_SECRET || "aeromro_internal_mesh_secret_key_2026";

  next();
};

module.exports = { forwardIdentity };
