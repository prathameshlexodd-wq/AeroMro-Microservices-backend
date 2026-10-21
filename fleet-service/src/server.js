const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();

// Dev 2 Day 8 Middleware Imports
const { authContext, requireAuth, requireRole } = require('./middleware/authContext');

const app = express();
const PORT = process.env.PORT || 5001;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));
app.use(authContext); // Global downstream auth context reader

// 1. Health check route (Public - No Auth Required)
app.get('/health', (req, res) => {
  res.status(200).json({
    service: 'Fleet & Flight Operations Service',
    status: 'ONLINE',
    port: PORT,
    database: 'fleet_db',
    timestamp: new Date().toISOString()
  });
});

// 2. Debug route: Reads identity headers passed from Gateway (Shows user data)
app.get('/api/fleet/debug/whoami', (req, res) => {
  res.status(200).json({
    message: 'User Context Received from Gateway into Fleet Service',
    user: req.user || 'Anonymous (No headers received)'
  });
});

// 3. Test route: Requires ANY Authenticated User (Must come via Gateway)
app.get('/api/fleet/debug/protected-any', requireAuth, (req, res) => {
  res.status(200).json({
    status: 'ACCESS_GRANTED ✅',
    message: 'Request successfully authenticated via Gateway!',
    user: req.user
  });
});

// 4. Test route: Protected for Admin & Manager only (RBAC Guard)
app.get('/api/fleet/debug/manager-only', requireRole(['ADMIN', 'MANAGER']), (req, res) => {
  res.status(200).json({
    status: 'ACCESS_GRANTED ✅',
    message: 'Welcome Fleet Manager / Admin, access authorized!',
    user: req.user
  });
});

// Root welcome route
app.get('/', (req, res) => {
  res.send('✈️ Fleet Service API is running...');
});

// Start server
app.listen(PORT, () => {
  console.log(`✈️ [Fleet Service] running live on http://localhost:${PORT}`);
});
