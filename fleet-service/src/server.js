
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();
const prisma = require('./prisma');
const aircraftRoutes = require('./routes/aircraft.routes');
const { validateStatusTransition } = require('./middleware/statusGuard');

// Day 8: Downstream authentication middleware
const {
  authContext,
  requireAuth,
  requireRole
} = require('./middleware/authContext');

const app = express();
const PORT = process.env.PORT || 5001;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));
app.use(authContext);
app.use('/api/fleet/aircraft', aircraftRoutes);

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


// ============================================================================
// DAY 13: GET SINGLE AIRCRAFT DETAILS 360° PROFILE (Prathamesh)
// Route: GET /api/fleet/aircraft/:tailNumber
// Access: Any Authenticated User (Admin, Manager, Technician, QA)
// ============================================================================
app.get('/api/fleet/aircraft/:tailNumber', requireAuth, async (req, res) => {
  try {
    let { tailNumber } = req.params;

    // 1. Validation & Normalization
    if (!tailNumber || !tailNumber.trim()) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: 'Tail number parameter is required in URL'
      });
    }

    // Always search with sanitized uppercase tail number (e.g. vt-del -> VT-DEL)
    const normalizedTail = tailNumber.trim().toUpperCase();

    // 2. Fetch Aircraft from PostgreSQL with Nested Relations
    const aircraft = await prisma.aircraft.findUnique({
      where: {
        tailNumber: normalizedTail
      },
      include: {
        // Plane se judi last 5 flights fetch karein (Newest first)
        flightLogs: {
          take: 5,
          orderBy: {
            flightDate: 'desc'
          }
        },
        // Plane se jude scheduled / due maintenance checks fetch karein
        maintenanceChecks: {
          orderBy: {
            createdAt: 'desc'
          }
        }
      }
    });

    // 3. Check if aircraft exists
    if (!aircraft) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        error: `Aircraft with tail number '${normalizedTail}' does not exist in the fleet.`
      });
    }

    // 4. Return Complete 360 Profile
    return res.status(200).json({
      status: 'SUCCESS ✅',
      message: `Aircraft profile fetched successfully for ${normalizedTail}`,
      aircraft: aircraft
    });

  } catch (error) {
    console.error('[Fleet Service] Fetch aircraft details error:', error);
    return res.status(500).json({
      status: 'SERVER_ERROR',
      error: 'Failed to retrieve aircraft details due to an internal server error.'
    });
  }
});




// ============================================================================
// DAY 14: FLEET STATUS TRANSITION API (PATCH /api/fleet/aircraft/:id/status)
// Restricted: Only Admin & Manager can toggle status
// Flow: requireRole -> validateStatusTransition (Guard) -> Database Update
// ============================================================================
app.patch('/api/fleet/aircraft/:id/status', requireRole(['ADMIN', 'MANAGER']), validateStatusTransition, async (req, res) => {
  try {
    const nextStatus = req.nextStatus;
    const reason = req.transitionReason;
    const targetAircraft = req.targetAircraft;

    const updateData = {
      status: nextStatus,
      updatedAt: new Date()
    };

    if (nextStatus === 'RETIRED') {
      updateData.retiredAt = new Date();
    }

    // Update using targetAircraft.id
    const updatedAircraft = await prisma.aircraft.update({
      where: { id: targetAircraft.id },
      data: updateData
    });

    return res.status(200).json({
      status: 'SUCCESS ✅',
      message: `Aircraft ${updatedAircraft.tailNumber} status successfully changed to ${nextStatus}`,
      previousStatus: targetAircraft.status,
      currentStatus: updatedAircraft.status,
      reason: reason || 'Routine operational update',
      aircraft: updatedAircraft
    });

  } catch (error) {
    console.error('[Fleet Service] Status update error:', error);
    return res.status(500).json({
      status: 'SERVER_ERROR',
      error: 'Failed to update aircraft status.'
    });
  }
});








// Start server
app.listen(PORT, () => {
  console.log(`Fleet Service running on http://localhost:${PORT}`);
});
