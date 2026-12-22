
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();

const aircraftRoutes = require('./routes/aircraft.routes');
const maintenanceRoutes = require('./routes/maintenance.routes');
const flightsRoutes = require('./routes/flights.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const internalRoutes = require('./routes/internal.routes');
const { syncAllFleetDueStatuses } = require('./services/maintenanceDueEngine.service');

// Day 8: Downstream authentication middleware
const {
  authContext,
  requireAuth,
  requireRole
} = require('./middleware/authContext');

const app = express();
const PORT = process.env.PORT || 5001;

// Middlewares
//app.use(cors());
app.use(express.json());
app.use(morgan('dev'));
app.use(authContext);
app.use('/api/fleet/aircraft', aircraftRoutes);
app.use('/api/fleet/maintenance', maintenanceRoutes);
app.use('/api/fleet/flights', flightsRoutes);
app.use('/api/fleet/dashboard', dashboardRoutes);
app.use('/api/internal', internalRoutes);

// Gateway-compatible health route
app.get('/api/fleet/health', (req, res) => {
  res.status(200).json({
    service: 'Fleet & Flight Operations Service',
    status: 'ONLINE',
    port: PORT,
    database: 'fleet_db',
    timestamp: new Date().toISOString()
  });
});

// Health check route (public)
app.get('/health', (req, res) => {
  res.status(200).json({
    service: 'Fleet & Flight Operations Service',
    status: 'ONLINE',
    port: PORT,
    database: 'fleet_db',
    timestamp: new Date().toISOString()
  });
});

// Day 8: Debug route to inspect forwarded identity
app.get('/api/fleet/debug/whoami', (req, res) => {
  res.status(200).json({
    message: 'User Context Received from Gateway into Fleet Service',
    user: req.user || 'Anonymous (No headers received)'
  });
});

// Day 8: Route requiring an authenticated user
app.get(
  '/api/fleet/debug/protected-any',
  requireAuth,
  (req, res) => {
    res.status(200).json({
      status: 'ACCESS_GRANTED',
      message: 'Request successfully authenticated via Gateway!',
      user: req.user
    });
  }
);

// Day 8: Admin and Manager only
app.get(
  '/api/fleet/debug/manager-only',
  requireRole(['ADMIN', 'MANAGER']),
  (req, res) => {
    res.status(200).json({
      status: 'ACCESS_GRANTED',
      message: 'Welcome Fleet Manager / Admin, access authorized!',
      user: req.user
    });
  }
);

// Gateway-compatible integration test route
app.get('/api/fleet/test-ping', (req, res) => {
  res.status(200).json({
    service: 'Fleet Service',
    status: 'SUCCESS',
    message: 'Fleet Service test route reached successfully!',
    user: {
      userId: req.headers['x-user-id'] || null,
      role: req.headers['x-user-role'] || null
    },
    timestamp: new Date().toISOString()
  });
});

// Day 9: Test route for API Gateway integration
app.get('/test-ping', (req, res) => {
  res.status(200).json({
    service: 'Fleet Service',
    status: 'SUCCESS',
    message: 'Fleet Service test route reached successfully!',
    user: {
      userId: req.headers['x-user-id'] || null,
      role: req.headers['x-user-role'] || null
    },
    timestamp: new Date().toISOString()
  });
});

// Root welcome route
app.get('/', (req, res) => {
  res.send('Fleet Service API is running...');
});


// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[Fleet Service Uncaught Error]:', err.stack);
  res.status(500).json({
    status: 'SERVER_ERROR',
    message: 'An unexpected internal error occurred.'
  });
});

// Start server only when this file is executed directly.
if (require.main === module) {
  const DUE_SYNC_INTERVAL_MS = Number(process.env.DUE_SYNC_INTERVAL_MS) || 60 * 60 * 1000;
  let isDueSyncRunning = false;

  const runScheduledDueSync = async () => {
    if (isDueSyncRunning) return;
    isDueSyncRunning = true;
    try {
      const summary = await syncAllFleetDueStatuses();
      if (summary.totalChecksUpdated > 0) {
        console.log(
          `[Fleet Due Cron] Scanned ${summary.totalAircraftScanned} aircraft, updated ${summary.totalChecksUpdated} checks.`
        );
      }
    } catch (err) {
      console.error('[Fleet Due Cron] Scheduled sync failed:', err.message);
    } finally {
      isDueSyncRunning = false;
    }
  };

  app.listen(PORT, () => {
    console.log(`Fleet Service running on http://localhost:${PORT}`);
    setTimeout(runScheduledDueSync, 10000).unref();
    setInterval(runScheduledDueSync, DUE_SYNC_INTERVAL_MS).unref();
  });
}

// Export Express app for automated testing.
module.exports = app;