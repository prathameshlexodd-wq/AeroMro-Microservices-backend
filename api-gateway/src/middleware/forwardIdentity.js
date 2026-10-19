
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

  // Remove any identity headers supplied by the client.
  delete req.headers["x-user-id"];
  delete req.headers["x-user-role"];

  // Set identity only from the verified JWT claims.
  req.headers["x-user-id"] = req.user.userId;
  req.headers["x-user-role"] = req.user.role;

  next();
};

module.exports = { forwardIdentity };
