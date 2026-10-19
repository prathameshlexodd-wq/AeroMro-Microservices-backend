
require("dotenv").config();

const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");

const healthRoutes = require("./src/routes/health.routes");
const { verifyToken } = require("./src/middleware/authMiddleware");
const { requireRole } = require("./src/middleware/requireRole");
const authRoutes = require("./src/routes/auth.routes");
const { forwardIdentity } = require("./src/middleware/forwardIdentity");

const app = express();
const PORT = 5000;

app.use(express.json());

// Health check
app.use("/", healthRoutes);

// Registration and login
app.use("/api/auth", authRoutes);

// Day 6: Temporary role-based authorization test route
app.get(
  "/api/admin/test",
  verifyToken,
  requireRole(["ADMIN", "MANAGER"]),
  (req, res) => {
    res.status(200).json({
      status: "ACCESS_GRANTED",
      message: "You have permission to access this admin test route.",
      user: {
        userId: req.user.userId,
        email: req.user.email,
        role: req.user.role,
      },
    });
  }
);

// Day 8: Verify identity and forward trusted user headers
app.use(
  "/api/fleet",
  verifyToken,
  forwardIdentity,
  createProxyMiddleware({
    target: "http://localhost:5001",
    changeOrigin: true,
  })
);
app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});
