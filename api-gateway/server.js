require("dotenv").config();
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { createProxyMiddleware } = require("http-proxy-middleware");

// Routes & Middlewares Imports
const healthRoutes = require("./src/routes/health.routes");
const authRoutes = require("./src/routes/auth.routes");
const { validateRegister } = require("./src/middleware/validateRegister");
const { verifyToken } = require("./src/middleware/authMiddleware");

// Downstream Proxy Config
const { woProxy } = require("./src/proxy/woProxy");

const app = express();
const PORT = process.env.PORT || 5000;

// ============================================================================
// 1. GLOBAL CORS CONFIGURATION (Fix for Bug 2: Frontend Access)
// ============================================================================
app.use(cors({
  origin: "*", // Allows React Vite (port 5173), Postman, and Mobile clients
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-user-id", "x-user-role"]
}));

// ============================================================================
// 2. REVERSE PROXIES (MUST BE MOUNTED BEFORE express.json() to prevent request hanging!)
// ============================================================================

// [Proxy A] Fleet & Flight Operations Service (Port 5001)

app.use(
  "/api/fleet",
  verifyToken,
  (req, res, next) => {
    req.url = "/api/fleet" + req.url;
    next();
  },
  createProxyMiddleware({
    target: process.env.FLEET_SERVICE_URL || "http://localhost:5001",
    changeOrigin: true,
    on: {
      proxyReq: (proxyReq, req, res) => {
        // Secure downstream signature to prevent header spoofing
        const internalSecret = process.env.INTERNAL_SERVICE_SECRET || "aeromro_internal_mesh_secret_key_2026";
        proxyReq.setHeader("x-internal-secret", internalSecret);

        if (req.user) {
          if (req.user.userId) {
            proxyReq.setHeader("x-user-id", req.user.userId);
          }
          if (req.user.role) {
            proxyReq.setHeader("x-user-role", req.user.role);
          }
          if (req.user.email) {
            proxyReq.setHeader("x-user-email", req.user.email);
          }
        }
      }
    }
  })
);

// [Proxy B] Work Order & QA Service (Port 5002)
app.use(
  "/api/work-orders",
  verifyToken,
  (req, res, next) => {
    req.url = "/api/work-orders" + req.url; // Restore path stripped by Express
    next();
  },
  woProxy
);

// ============================================================================
// 3. BODY PARSER (Mounted AFTER Proxies so Gateway routes can parse body)
// ============================================================================
app.use(express.json());

// ============================================================================
// 4. GATEWAY DIRECT ROUTES
// ============================================================================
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

// Start Gateway
app.listen(PORT, () => {
  console.log(`🚀 API Gateway running on port ${PORT}`);
});
