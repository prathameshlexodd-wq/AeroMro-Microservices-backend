require("dotenv").config();

const express = require("express");
const jwt = require("jsonwebtoken");
const { createProxyMiddleware } = require("http-proxy-middleware");

// Routes & Middlewares Imports
const healthRoutes = require("./src/routes/health.routes");
const authRoutes = require("./src/routes/auth.routes");
const { validateRegister } = require("./src/middleware/validateRegister");
const { verifyToken } = require("./src/middleware/authMiddleware");
const { requireRole } = require("./src/middleware/requireRole");
const { forwardIdentity } = require("./src/middleware/forwardIdentity");

// Check path: if proxy is inside src, use './src/proxy/woProxy'
const { woProxy } = require("./src/proxy/woProxy");

const app = express();
const PORT = process.env.PORT || 5000;

// 1. Mount Proxies (POST/PATCH body conflict se bachne ke liye safe setup)
// Day 8: Verify identity and forward trusted user headers to Fleet Service
app.use(
  "/api/fleet",
  verifyToken,
  forwardIdentity,
  createProxyMiddleware({
    target: process.env.FLEET_SERVICE_URL || "http://localhost:5001",
    changeOrigin: true,
  })
);

// Mount Work Order Service Proxy
app.use("/api/work-orders", woProxy);

// 2. Global Middlewares (For Auth & Gateway own routes)
app.use(express.json());

// 3. Gateway Own Routes
app.use("/", healthRoutes);
app.use("/api/auth", authRoutes);

// Gateway Health check route
app.get("/health", (req, res) => {
  res.status(200).json({
    service: "API-Gateway",
    status: "ONLINE",
    port: PORT,
    timestamp: new Date().toISOString(),
  });
});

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

// Temporary test endpoint to verify Day 4 Validation logic
app.post("/api/auth/validate-test", validateRegister, (req, res) => {
  res.status(200).json({
    status: "SUCCESS ✅",
    message: "All validation checks passed perfectly!",
    validatedData: req.body,
  });
});

// TEST ROUTE: Mint a quick token for testing (temporary helper)
app.get("/api/auth/test-token", (req, res) => {
  const secret = process.env.JWT_SECRET || "super_secret_aeromro_key_2026";
  const samplePayload = {
    userId: "11111111-1111-1111-1111-000000000003",
    email: "tech1@aeromro.com",
    role: "TECHNICIAN",
  };
  const token = jwt.sign(samplePayload, secret, { expiresIn: "1h" });
  res.status(200).json({
    message: "Temporary token generated for Day 5 testing",
    token: token,
  });
});

// PROTECTED TEST ROUTE: Using verifyToken middleware
app.get("/api/protected/profile-test", verifyToken, (req, res) => {
  res.status(200).json({
    status: "ACCESS_GRANTED ✅",
    message: "Congratulations! Your JWT verifyToken middleware works perfectly.",
    authenticatedUser: req.user,
  });
});

app.listen(PORT, () => {
  console.log(`🚀 API Gateway running on port ${PORT}`);
});