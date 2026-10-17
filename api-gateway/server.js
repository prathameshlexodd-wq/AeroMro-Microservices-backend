require("dotenv").config();
const express = require("express");
const jwt = require('jsonwebtoken');
const { createProxyMiddleware } = require("http-proxy-middleware");
const healthRoutes = require("./src/routes/health.routes");
const { validateRegister } = require('./src/middleware/validateRegister');
const { verifyToken } = require('./src/middleware/authMiddleware');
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

// 1. TEST ROUTE: Mint a quick token for testing (temporary helper)
app.get('/api/auth/test-token', (req, res) => {
  const secret = process.env.JWT_SECRET || 'super_secret_aeromro_key_2026';
  
  // Fake payload for technician
  const samplePayload = {
    userId: '11111111-1111-1111-1111-000000000003',
    email: 'tech1@aeromro.com',
    role: 'TECHNICIAN'
  };
  const token = jwt.sign(samplePayload, secret, { expiresIn: '1h' });
  res.status(200).json({
    message: 'Temporary token generated for Day 5 testing',
    token: token
  });
});
// 2. PROTECTED TEST ROUTE: Using your verifyToken middleware
app.get('/api/protected/profile-test', verifyToken, (req, res) => {
  res.status(200).json({
    status: 'ACCESS_GRANTED ✅',
    message: 'Congratulations! Your JWT verifyToken middleware works perfectly.',
    authenticatedUser: req.user
  });
});



// Temporary test endpoint to verify Day 4 Validation logic
app.post('/api/auth/validate-test', validateRegister, (req, res) => {
  res.status(200).json({
    status: 'SUCCESS ✅',
    message: 'All validation checks passed perfectly!',
    validatedData: req.body
  });
});



app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});
