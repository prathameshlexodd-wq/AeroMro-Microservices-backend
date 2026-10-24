const { createProxyMiddleware } = require('http-proxy-middleware');

const WO_SERVICE_URL = process.env.WO_SERVICE_URL || 'http://localhost:5002';
const INTERNAL_SERVICE_SECRET = process.env.INTERNAL_SERVICE_SECRET || 'aeromro_internal_mesh_secret_key_2026';

// http-proxy-middleware v4 compatible configuration
const woProxy = createProxyMiddleware({
  target: WO_SERVICE_URL,
  changeOrigin: true,
  // v4 uses 'on' object with event handlers
  on: {
    proxyReq: (proxyReq, req) => {
      // Secure downstream signature to prevent header spoofing
      proxyReq.setHeader('x-internal-secret', INTERNAL_SERVICE_SECRET);

      // Inject authenticated user headers to wo-service
      if (req.user) {
        if (req.user.userId) proxyReq.setHeader('x-user-id', req.user.userId);
        if (req.user.role)   proxyReq.setHeader('x-user-role', req.user.role);
        if (req.user.email)  proxyReq.setHeader('x-user-email', req.user.email);
      }
      console.log(`[WO Proxy] 🔀 ${req.method} ${req.url} -> ${WO_SERVICE_URL}${req.url}`);
    },
    error: (err, req, res) => {
      console.error('[WO Proxy Error] ❌', err.message);
      if (res && !res.headersSent) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'SERVICE_UNAVAILABLE',
          error: 'Work Order Service is currently offline.'
        }));
      }
    }
  }
});

module.exports = { woProxy };