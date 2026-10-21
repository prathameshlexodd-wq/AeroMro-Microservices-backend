const { createProxyMiddleware } = require('http-proxy-middleware');

const WO_SERVICE_URL = process.env.WO_SERVICE_URL || 'http://localhost:5002';

/**
 * Proxy configuration for Work Order & QA Service
 * Forwards requests from Gateway (Port 5000) to wo-service (Port 5002)
 * Injects authenticated user context headers
 */
const woProxy = createProxyMiddleware({
  target: WO_SERVICE_URL,
  changeOrigin: true,
  pathRewrite: (path, req) => {
    return req.originalUrl;
  },
  timeout: 5000,
  proxyTimeout: 5000,
  on: {
    proxyReq: (proxyReq, req, res) => {
      // 🚀 INJECT USER HEADERS TO DOWNSTREAM WO-SERVICE
      if (req.user) {
        if (req.user.userId) proxyReq.setHeader('x-user-id', req.user.userId);
        if (req.user.role) proxyReq.setHeader('x-user-role', req.user.role);
        if (req.user.email) proxyReq.setHeader('x-user-email', req.user.email);
      }

      console.log(`[Gateway Proxy] 🔀 Forwarding ${req.method} ${req.originalUrl} -> ${WO_SERVICE_URL}${req.originalUrl}`);
    },
    error: (err, req, res) => {
      console.error('[Gateway Proxy Error] ❌ Work Order Service unreachable:', err.message);
      res.status(503).json({
        status: 'SERVICE_UNAVAILABLE',
        error: 'Work Order Service is currently offline or unreachable. Please try again later.'
      });
    }
  }
});

module.exports = { woProxy };