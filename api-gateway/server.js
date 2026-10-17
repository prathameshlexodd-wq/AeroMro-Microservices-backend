require("dotenv").config();
const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const healthRoutes = require("./src/routes/health.routes");
const authRoutes = require("./src/routes/auth.routes");

const app = express();
const PORT = 5000;

app.use(express.json());

// Health check
app.use("/", healthRoutes);
app.use("/api/auth", authRoutes);

// Forward fleet requests to Fleet Service
app.use(
  "/api/fleet",
  createProxyMiddleware({
    target: "http://localhost:5001",
    changeOrigin: true,
  })
);

app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});
