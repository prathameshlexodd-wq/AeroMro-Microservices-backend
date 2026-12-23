require("dotenv").config();
//require("dotenv").config();

// if the seacret key is missing it will show errro on console 
if (!process.env.INTERNAL_SERVICE_SECRET) {
  console.error("FATAL CONFIG ERROR: INTERNAL_SERVICE_SECRET is missing from .env! Gateway exiting.");
  process.exit(1);
}

//const express = require("express");
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { createProxyMiddleware } = require("http-proxy-middleware");

// Routes & Middlewares Imports
const healthRoutes = require("./src/routes/health.routes");
const authRoutes = require("./src/routes/auth.routes");
const commandCenterRoutes = require("./src/routes/commandCenter.routes");
const { validateRegister } = require("./src/middleware/validateRegister");
const { verifyToken } = require("./src/middleware/authMiddleware");

// Downstream Proxy Config
const { woProxy } = require("./src/proxy/woProxy");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 5000;

/// ============================================================================
// 1. GLOBAL CORS CONFIGURATION (Allowlist + Credentials Support)
// ============================================================================
const allowedOrigins = (
  process.env.CORS_ORIGIN || "http://localhost:5173,http://127.0.0.1:5173"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests without Origin header (Postman, curl, server-to-server)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const corsError = new Error(`CORS policy blocked origin: ${origin}`);
      corsError.statusCode = 403;
      return callback(corsError);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
  })
);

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
    timeout: 30000, // 10 seconds timeout
    proxyTimeout: 30000, // 10 seconds proxy timeout
    on: {
      proxyReq: (proxyReq, req, res) => {
           // 1. STRIP / DELETE any client-supplied internal headers (Security Defense)
        proxyReq.removeHeader("x-user-id");
        proxyReq.removeHeader("x-user-role");
        proxyReq.removeHeader("x-user-email");
        proxyReq.removeHeader("x-internal-secret");

        // Secure downstream signature to prevent header spoofing
        const internalSecret = process.env.INTERNAL_SERVICE_SECRET ;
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
        },
         //  FLEET PROXY ERROR HANDLER (Gateway ko crash se bachata hai)
      error: (err, req, res) => {
        console.error('[Fleet Proxy Error]:', err.message);
        if (res && !res.headersSent) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            status: 'SERVICE_UNAVAILABLE',
            error: 'Fleet Service is currently offline or unreachable.'
          }));
        }
      }
    }
  })
);

// [Proxy B] Work Order & QA Service (Port 5002)
app.use(
  "/api/work-orders",
  verifyToken,
  createProxyMiddleware({
    target: process.env.WORK_ORDERS_SERVICE_URL || "http://localhost:5002",
    changeOrigin: true,
    timeout: 30000,
    proxyTimeout: 30000,
    pathRewrite: (path) => "/api/work-orders" + (path === "/" ? "" : path),
    on: {
      proxyReq: (proxyReq, req, res) => {
        // 1. STRIP / DELETE any client-supplied internal headers (Security Defense)
        proxyReq.removeHeader("x-user-id");
        proxyReq.removeHeader("x-user-role");
        proxyReq.removeHeader("x-user-email");
        proxyReq.removeHeader("x-internal-secret");

        const internalSecret = process.env.INTERNAL_SERVICE_SECRET ;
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
      },
      error: (err, req, res) => {
        console.error('[Work order Proxy Error]:', err.message);
        if (res && !res.headersSent) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            status: 'SERVICE_UNAVAILABLE',
            error: 'Work Order Service is currently offline or unreachable.'
          }));

    }
      }
    }
  })
);

// ============================================================================
// 3. BODY PARSER (Mounted AFTER Proxies so Gateway routes can parse body)
// ============================================================================
app.use(express.json({limit: "10kb"}));

// ============================================================================
// 4. GATEWAY DIRECT ROUTES
// ============================================================================
app.use("/", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/command-center", commandCenterRoutes);



// 404 Handler for undefined Gateway routes
app.use((req, res) => {
  res.status(404).json({
    status: "NOT_FOUND",
    error: `Route '${req.method} ${req.originalUrl}' not found on API Gateway.`
  });
});
// Global Error Handler for Gateway
app.use((err, req, res, next) => {
  console.error('[API Gateway Uncaught Error]:', err);
  res.status(500).json({
    status: "INTERNAL_ERROR",
    error: "An unexpected error occurred on the API Gateway."
  });
});

// Start Gateway
app.listen(PORT, () => {
  console.log(` API Gateway running on port ${PORT}`);
});
