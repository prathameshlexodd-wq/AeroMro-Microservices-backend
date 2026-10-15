
const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const healthRoutes = require("./src/routes/health.routes");

const app = express();
const PORT = 5000;

app.use(express.json());

// API Gateway health check
app.use("/", healthRoutes);

// Forward fleet requests to Fleet Service
app.use(
  "/api/fleet",
  createProxyMiddleware({
    target: "http://localhost:5001",
    changeOrigin: true,
    pathRewrite: {
      "^/api/fleet": "/api/fleet",
    },
  })
);

app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});
