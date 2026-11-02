const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../prisma');
const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');
const {
  validateStatusTransition
} = require('../middleware/statusGuard');
const {
  calculateHealthScore,
  recalculateAircraftHealth,
  getAircraftHealthBreakdown
} = require('../services/aircraftHealth.service');

const router = express.Router();

const ALLOWED_STATUSES = [
  'ACTIVE',
  'IN_MAINTENANCE',
  'GROUNDED',
  'RETIRED'
];

const ALLOWED_TRANSITIONS = {
  ACTIVE: ['IN_MAINTENANCE', 'GROUNDED', 'RETIRED'],
  IN_MAINTENANCE: ['ACTIVE', 'GROUNDED', 'RETIRED'],
  GROUNDED: ['ACTIVE', 'IN_MAINTENANCE', 'RETIRED'],
  RETIRED: []
};

// ============================================================================
// 1. GET ALL AIRCRAFT (With Pagination & Status Filter)
// Route: GET /api/fleet/aircraft
// ============================================================================
router.get('/', requireAuth, async (req, res) => {
  try {
    const { page = '1', limit = '10', status } = req.query;

    const pageNumber = Number(page);
    const pageSize = Number(limit);

    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'page must be a positive integer and limit must be between 1 and 100.'
      });
    }

    if (
      status !== undefined &&
      (typeof status !== 'string' || !ALLOWED_STATUSES.includes(status))
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`
      });
    }

    const skip = (pageNumber - 1) * pageSize;
    const where = status ? { status } : {};

    const [aircraft, totalRecords] = await Promise.all([
      prisma.aircraft.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: {
          createdAt: 'desc'
        }
      }),
      prisma.aircraft.count({ where })
    ]);

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Aircraft retrieved successfully.',
      data: aircraft,
      pagination: {
        page: pageNumber,
        limit: pageSize,
        totalRecords,
        totalPages: Math.ceil(totalRecords / pageSize)
      }
    });
  } catch (error) {
    console.error('Aircraft listing failed:', error);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve aircraft at this time.'
    });
  }
});

// ============================================================================
// 2. ONBOARD NEW AIRCRAFT
// Route: POST /api/fleet/aircraft
// ============================================================================
router.post(
  '/',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER']),
  async (req, res) => {
    try {
      const {
        tailNumber,
        model,
        manufacturer,
        serialNumber,
        baseAirport,
        engineType,
        yearManufactured,
        totalFlightHours,
        totalCycles,
        status,
        icao24,
        registration
      } = req.body;

      const requiredFields = {
        tailNumber,
        model,
        manufacturer,
        serialNumber,
        baseAirport
      };

      const missingFields = Object.entries(requiredFields)
        .filter(([, value]) => typeof value !== 'string' || !value.trim())
        .map(([field]) => field);

      if (missingFields.length > 0) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Required fields are missing or invalid.',
          fields: missingFields
        });
      }

      const normalizedTailNumber = tailNumber.trim().toUpperCase();
      const normalizedSerialNumber = serialNumber.trim();
      const normalizedBaseAirport = baseAirport.trim().toUpperCase();

      if (!/^[A-Z0-9-]+$/.test(normalizedTailNumber)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Tail number may contain only letters, numbers, and hyphens.'
        });
      }

      if (!/^[A-Z]{3}$/.test(normalizedBaseAirport)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Base airport must be a three-letter IATA code.'
        });
      }

      if (
        typeof model !== 'string' ||
        typeof manufacturer !== 'string' ||
        !model.trim() ||
        !manufacturer.trim() ||
        !normalizedSerialNumber
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Model, manufacturer, and serial number must be non-empty strings.'
        });
      }

      if (
        totalFlightHours !== undefined &&
        (typeof totalFlightHours !== 'number' || !Number.isFinite(totalFlightHours) || totalFlightHours < 0)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'totalFlightHours must be a non-negative number.'
        });
      }

      if (
        totalCycles !== undefined &&
        (!Number.isInteger(totalCycles) || totalCycles < 0)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'totalCycles must be a non-negative integer.'
        });
      }

      if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`
        });
      }

      if (
        yearManufactured !== undefined &&
        (!Number.isInteger(yearManufactured) || yearManufactured < 1900 || yearManufactured > new Date().getFullYear() + 1)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'yearManufactured must be a valid year.'
        });
      }

      const initialStatus = status ?? 'ACTIVE';
      const initialHealthScore = calculateHealthScore(initialStatus, 0);

      const aircraft = await prisma.aircraft.create({
        data: {
          tailNumber: normalizedTailNumber,
          model: model.trim(),
          manufacturer: manufacturer.trim(),
          serialNumber: normalizedSerialNumber,
          baseAirport: normalizedBaseAirport,
          ...(engineType !== undefined && { engineType }),
          ...(yearManufactured !== undefined && { yearManufactured }),
          ...(totalFlightHours !== undefined && { totalFlightHours }),
          ...(totalCycles !== undefined && { totalCycles }),
          status: initialStatus,
          healthScore: initialHealthScore,
          ...(icao24 !== undefined && { icao24 }),
          ...(registration !== undefined && { registration })
        }
      });

      return res.status(201).json({
        status: 'SUCCESS',
        message: 'Aircraft onboarded successfully.',
        data: aircraft
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return res.status(409).json({
          status: 'CONFLICT',
          message: 'An aircraft with this tail number or serial number already exists.'
        });
      }

      console.error('Aircraft onboarding failed:', error);
      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to onboard aircraft at this time.'
      });
    }
  }
);

// ============================================================================
// 3. GET SINGLE AIRCRAFT 360° PROFILE BY TAIL NUMBER
// Route: GET /api/fleet/aircraft/:tailNumber
// ============================================================================
router.get('/:tailNumber', requireAuth, async (req, res) => {
  try {
    const { tailNumber } = req.params;

    if (!tailNumber || !tailNumber.trim()) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Tail number parameter is required in URL.'
      });
    }

    const normalizedTail = tailNumber.trim().toUpperCase();

    const aircraft = await prisma.aircraft.findUnique({
      where: {
        tailNumber: normalizedTail
      },
      include: {
        flightLogs: {
          take: 5,
          orderBy: {
            flightDate: 'desc'
          }
        },
        maintenanceChecks: {
          orderBy: {
            createdAt: 'desc'
          }
        }
      }
    });

    if (!aircraft) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Aircraft with tail number '${normalizedTail}' does not exist in the fleet.`
      });
    }

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Aircraft profile fetched successfully for ${normalizedTail}`,
      data: aircraft,
      aircraft: aircraft // Backwards compatibility
    });
  } catch (error) {
    console.error('[Fleet Service] Fetch aircraft details error:', error);
    return res.status(500).json({
      status: 'SERVER_ERROR',
      message: 'Failed to retrieve aircraft details due to an internal server error.'
    });
  }
});

// ============================================================================
// 4. FLEET STATUS TRANSITION API (With Auto Health Recalculation)
// Route: PATCH /api/fleet/aircraft/:id/status
// ============================================================================
router.patch(
  '/:id/status',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER']),
  validateStatusTransition,
  async (req, res) => {
    try {
      const aircraft = req.targetAircraft;
      const requestedStatus = req.nextStatus;
      const reason = req.transitionReason;

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }

      const allowedNextStatuses = ALLOWED_TRANSITIONS[aircraft.status] || [];

      if (!allowedNextStatuses.includes(requestedStatus)) {
        return res.status(409).json({
          status: 'INVALID_STATUS_TRANSITION',
          message: `Cannot transition aircraft from ${aircraft.status} to ${requestedStatus}.`
        });
      }

      const updateData = {
        status: requestedStatus,
        ...(requestedStatus === 'RETIRED' ? { retiredAt: new Date() } : {})
      };

      const updatedAircraft = await prisma.$transaction(async (tx) => {
        await tx.aircraft.update({
          where: { id: aircraft.id },
          data: updateData
        });

        const overdueCheckCount = await tx.maintenanceCheck.count({
          where: {
            aircraftId: aircraft.id,
            status: 'OVERDUE'
          }
        });

        const healthScore = calculateHealthScore(requestedStatus, overdueCheckCount);

        return tx.aircraft.update({
          where: { id: aircraft.id },
          data: { healthScore }
        });
      });

      return res.status(200).json({
        status: 'SUCCESS',
        message: 'Aircraft status updated successfully.',
        data: {
          ...updatedAircraft,
          previousStatus: aircraft.status,
          transitionReason: reason
        },
        aircraft: updatedAircraft // Backwards compatibility
      });
    } catch (error) {
      console.error('Aircraft status transition failed:', error);
      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to update aircraft status at this time.'
      });
    }
  }
);

// ============================================================================
// 5. GET FLIGHT HISTORY FOR A SPECIFIC AIRCRAFT
// Supports: Search, Filtering and Pagination
// Route: GET /api/fleet/aircraft/:id/flight-logs
// ============================================================================
router.get('/:id/flight-logs', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;

    const {
      page = '1',
      limit = '10',
      flightNumber,
      route,
      origin,
      destination,
      source,
      startDate,
      endDate
    } = req.query;

    // Step 1: Validate aircraft ID
    if (!id || !id.trim()) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Aircraft ID is required in URL.'
      });
    }

    // Step 2: Validate pagination parameters
    const pageNumber = Number(page);
    const pageSize = Number(limit);

    if (
      typeof page !== 'string' ||
      typeof limit !== 'string' ||
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'page must be a positive integer and limit must be between 1 and 100.'
      });
    }

    // Step 3: Validate source
    if (
      source !== undefined &&
      (
        typeof source !== 'string' ||
        !['MANUAL', 'TRACKING'].includes(source.trim().toUpperCase())
      )
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'source must be either MANUAL or TRACKING.'
      });
    }

    // Step 4: Validate date format (YYYY-MM-DD)
    const isValidDate = (value) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
      }

      const date = new Date(`${value}T00:00:00.000Z`);

      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    };

    if (
      (startDate !== undefined && !isValidDate(startDate)) ||
      (endDate !== undefined && !isValidDate(endDate))
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'startDate and endDate must use a valid YYYY-MM-DD date format.'
      });
    }

    if (
      startDate !== undefined &&
      endDate !== undefined &&
      startDate > endDate
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'startDate cannot be later than endDate.'
      });
    }
    // Step 5: Check whether the aircraft exists (supports UUID or Tail Number)
    const normalizedIdentifier = id.trim();
    const aircraft = await prisma.aircraft.findFirst({
      where: {
        OR: [
          { id: normalizedIdentifier },
          { tailNumber: normalizedIdentifier.toUpperCase() }
        ]
      },
      select: {
        id: true,
        tailNumber: true
      }
    });

    if (!aircraft) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Aircraft not found.'
      });
    }

    // Step 6: Build dynamic Prisma filter
    const where = {
      aircraftId: aircraft.id
    };

    if (flightNumber && typeof flightNumber === 'string' && flightNumber.trim()) {
      where.flightNumber = {
        contains: flightNumber.trim(),
        mode: 'insensitive'
      };
    }

    if (route && typeof route === 'string' && route.trim()) {
      where.route = {
        contains: route.trim(),
        mode: 'insensitive'
      };
    }

    if (origin && typeof origin === 'string' && origin.trim()) {
      where.origin = {
        equals: origin.trim(),
        mode: 'insensitive'
      };
    }

    if (destination && typeof destination === 'string' && destination.trim()) {
      where.destination = {
        equals: destination.trim(),
        mode: 'insensitive'
      };
    }

    if (source) {
      where.source = source.trim().toUpperCase();
    }

    // Step 7: Build flight date range filter
    if (startDate || endDate) {
      where.flightDate = {};

      if (startDate) {
        where.flightDate.gte = new Date(`${startDate}T00:00:00.000Z`);
      }

      if (endDate) {
        const endExclusive = new Date(`${endDate}T00:00:00.000Z`);
        endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

        where.flightDate.lt = endExclusive;
      }
    }

    // Step 8: Calculate pagination offset
    const skip = (pageNumber - 1) * pageSize;

    // Step 9: Retrieve filtered flight logs and total count
    const [flightLogs, totalRecords] = await Promise.all([
      prisma.flightLog.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [
          { flightDate: 'desc' },
          { createdAt: 'desc' },
          { id: 'desc' }
        ]
      }),

      prisma.flightLog.count({
        where
      })
    ]);

    // Step 10: Return filtered and paginated results
    return res.status(200).json({
      status: 'SUCCESS',
      message: `Flight history retrieved successfully for ${aircraft.tailNumber}.`,
      data: {
        aircraft: {
          id: aircraft.id,
          tailNumber: aircraft.tailNumber
        },
        flightLogs
      },
      filters: {
        flightNumber: flightNumber || null,
        route: route || null,
        origin: origin || null,
        destination: destination || null,
        source: source ? source.trim().toUpperCase() : null,
        startDate: startDate || null,
        endDate: endDate || null
      },
      pagination: {
        page: pageNumber,
        limit: pageSize,
        totalRecords,
        totalPages: Math.ceil(totalRecords / pageSize)
      }
    });

  } catch (error) {
    console.error('Flight history retrieval failed:', error);

    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve flight history at this time.'
    });
  }
});

// ============================================================================
// 6. RECORD FLIGHT LOG FOR AIRCRAFT
// Route: POST /api/fleet/aircraft/:id/flight-logs
// ============================================================================
router.post(
  '/:id/flight-logs',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN']),
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        flightNumber,
        route,
        origin,
        destination,
        flightHours,
        cycles = 1,
        flightDate,
        departedAt,
        arrivedAt,
        source
      } = req.body;

      if (typeof route !== 'string' || !route.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'route must be a non-empty string.'
        });
      }

      if (
        typeof flightHours !== 'number' ||
        !Number.isFinite(flightHours) ||
        flightHours <= 0 ||
        flightHours >= 1000
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'flightHours must be a positive number below 1000.'
        });
      }

      if (!Number.isInteger(cycles) || cycles < 0) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'cycles must be a non-negative integer.'
        });
      }

      const parsedFlightDate = new Date(flightDate);

      if (
        typeof flightDate !== 'string' ||
        !flightDate.trim() ||
        Number.isNaN(parsedFlightDate.getTime())
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'flightDate must be a valid date string.'
        });
      }

      let parsedDepartedAt;
      if (departedAt !== undefined && departedAt !== null) {
        parsedDepartedAt = new Date(departedAt);
        if (
          typeof departedAt !== 'string' ||
          !departedAt.trim() ||
          Number.isNaN(parsedDepartedAt.getTime())
        ) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'departedAt must be a valid date string.'
          });
        }
      }

      let parsedArrivedAt;

      if (arrivedAt !== undefined && arrivedAt !== null) {
        parsedArrivedAt = new Date(arrivedAt);

        if (
          typeof arrivedAt !== 'string' ||
          !arrivedAt.trim() ||
          Number.isNaN(parsedArrivedAt.getTime())
        ) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'arrivedAt must be a valid date string.'
          });
        }
      }

      const allowedSources = ['MANUAL', 'ACARS', 'IMPORT'];
      if (source !== undefined && !allowedSources.includes(source)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `source must be one of: ${allowedSources.join(', ')}.`
        });
      }

      for (const [field, value] of Object.entries({ flightNumber, origin, destination })) {
        if (value !== undefined && value !== null && (typeof value !== 'string' || !value.trim())) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: `${field} must be a non-empty string when provided.`
          });
        }
      }

      const aircraft = await prisma.aircraft.findUnique({
        where: { id },
        select: { id: true, tailNumber: true }
      });

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        const flightLog = await tx.flightLog.create({
          data: {
            aircraftId: aircraft.id,
            route: route.trim(),
            flightHours,
            cycles,
            flightDate: parsedFlightDate,
            ...(flightNumber !== undefined && { flightNumber: flightNumber.trim() }),
            ...(origin !== undefined && { origin: origin.trim() }),
            ...(destination !== undefined && { destination: destination.trim() }),
            ...(parsedDepartedAt && { departedAt: parsedDepartedAt }),
            ...(parsedArrivedAt && { arrivedAt: parsedArrivedAt }),
            ...(source !== undefined && { source })
          }
        });

        await tx.aircraft.update({
          where: { id: aircraft.id },
          data: {
            totalFlightHours: { increment: flightHours },
            totalCycles: { increment: cycles }
          }
        });

        const health = await recalculateAircraftHealth(aircraft.id, tx);

        return {
          flightLog,
          aircraft: {
            id: health.id,
            tailNumber: health.tailNumber,
            status: health.status,
            healthScore: health.healthScore,
            overdueCheckCount: health.overdueCheckCount
          }
        };
      });

      return res.status(201).json({
        status: 'SUCCESS',
        message: 'Flight log recorded successfully.',
        data: result
      });
    } catch (error) {
      console.error('Flight log creation failed:', error);
      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to record flight log at this time.'
      });
    }
  }
);


// ============================================================================
// 7. GET AIRCRAFT HEALTH BREAKDOWN & AIRWORTHINESS TIER (Day 15 Dev 2)
// Route: GET /api/fleet/aircraft/:id/health
// Access: Any Authenticated User (Admin, Manager, Technician, QA)
// ============================================================================
router.get('/:id/health', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !id.trim()) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Aircraft ID or Tail Number parameter is required in URL.'
      });
    }

    // Supports both UUID and Tail Number (e.g. VT-IND-101)
    const healthBreakdown = await getAircraftHealthBreakdown(id.trim());

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Health score breakdown retrieved successfully for ${healthBreakdown.tailNumber}`,
      data: healthBreakdown
    });
  } catch (error) {
    if (error.message.includes('not found')) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: error.message
      });
    }

    console.error('[Fleet Service] Health breakdown error:', error);
    return res.status(500).json({
      status: 'SERVER_ERROR',
      message: 'Failed to retrieve aircraft health breakdown.'
    });
  }
});

// ============================================================================
// 8. MANUAL AIRCRAFT HEALTH RECALCULATION & AUDIT SYNC (Day 15 Dev 2)
// Route: POST /api/fleet/aircraft/:id/health/recalculate
// Access: Restricted to ADMIN, MANAGER
// ============================================================================
router.post(
  '/:id/health/recalculate',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER']),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!id || !id.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Aircraft ID or Tail Number parameter is required.'
        });
      }

      // Smart lookup: Check if identifier is a Tail Number or UUID
      const aircraft = await prisma.aircraft.findFirst({
        where: {
          OR: [
            { id: id.trim() },
            { tailNumber: id.trim().toUpperCase() }
          ]
        },
        select: { id: true, tailNumber: true }
      });

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: `Aircraft '${id}' does not exist in fleet database.`
        });
      }

      // Execute recalculation logic and sync with PostgreSQL
      const updatedHealth = await recalculateAircraftHealth(aircraft.id);

      return res.status(200).json({
        status: 'SUCCESS',
        message: `Health score recalculated and synced for ${aircraft.tailNumber}`,
        data: updatedHealth
      });
    } catch (error) {
      console.error('[Fleet Service] Health recalculation failed:', error);
      return res.status(500).json({
        status: 'SERVER_ERROR',
        message: 'Failed to recalculate aircraft health score.'
      });
    }
  }
);

module.exports = router; 