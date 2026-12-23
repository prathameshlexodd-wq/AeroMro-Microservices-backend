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

// const {
//   updateAircraftMaintenanceDueStatus,
//   triggerAutoWorkOrdersForDueChecks
// } = require('../services/maintenanceDueEngine.service');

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
      // 1. Guard against null, primitive, or array bodies
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Request body must be a valid JSON object.'
        });
      }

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
        healthScore,
        icao24,
        registration
      } = req.body;

      // 2. Mandatory Fields Validation (Cannot be null, undefined, or empty string)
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

      // Normalization of Mandatory Fields
      const normalizedTailNumber = tailNumber.trim().toUpperCase();
      const normalizedSerialNumber = serialNumber.trim().toUpperCase();
      const normalizedBaseAirport = baseAirport.trim().toUpperCase();
      const trimmedModel = model.trim();
      const trimmedManufacturer = manufacturer.trim();

      // 3. Mandatory Format & Length Checks
      if (
        !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(normalizedTailNumber) ||
        normalizedTailNumber.length < 3 ||
        normalizedTailNumber.length > 15
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Tail number must be between 3 and 15 alphanumeric characters or hyphens (without consecutive or leading/trailing hyphens).'
        });
      }

      if (!/^[A-Z]{3}$/.test(normalizedBaseAirport)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Base airport must be a valid three-letter IATA code.'
        });
      }

      if (trimmedModel.length > 100 || trimmedManufacturer.length > 100 || normalizedSerialNumber.length > 100) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Model, manufacturer, and serial number must not exceed 100 characters.'
        });
      }

      // 4. Optional String Fields (null/undefined allowed; empty string/wrong type rejected)
      let normalizedEngineType = null;
      if (engineType != null) {
        if (typeof engineType !== 'string' || !engineType.trim() || engineType.trim().length > 100) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'engineType must be a non-empty string with maximum 100 characters.'
          });
        }
        normalizedEngineType = engineType.trim();
      }

      let normalizedRegistration = null;
      if (registration != null) {
        if (typeof registration !== 'string' || !registration.trim() || registration.trim().length > 20) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'registration must be a non-empty string with maximum 20 characters.'
          });
        }
        normalizedRegistration = registration.trim().toUpperCase();
      }

      let normalizedIcao24 = null;
      if (icao24 != null) {
        if (typeof icao24 !== 'string' || !/^[0-9A-Fa-f]{6}$/.test(icao24.trim())) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'icao24 must be a valid 6-character hexadecimal code.'
          });
        }
        normalizedIcao24 = icao24.trim().toUpperCase();
      }

      // 5. Optional Numeric Fields (null/undefined allowed)
      let normalizedFlightHours = undefined;
      if (totalFlightHours != null) {
        if (typeof totalFlightHours !== 'number' || !Number.isFinite(totalFlightHours) || totalFlightHours < 0 || totalFlightHours > 99999999.99) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'totalFlightHours must be a non-negative number up to 99999999.99.'
          });
        }
        normalizedFlightHours = totalFlightHours;
      }

      let normalizedCycles = undefined;
      if (totalCycles != null) {
        if (!Number.isInteger(totalCycles) || totalCycles < 0 || totalCycles > 2147483647) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'totalCycles must be a non-negative integer up to 2147483647.'
          });
        }
        normalizedCycles = totalCycles;
      }

      let normalizedYear = null;
      if (yearManufactured != null) {
        if (!Number.isInteger(yearManufactured) || yearManufactured < 1900 || yearManufactured > new Date().getFullYear() + 1) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'yearManufactured must be a valid year.'
          });
        }
        normalizedYear = yearManufactured;
      }

      //  healthScore Validation (0 to 100 integer)
      let customHealthScore = undefined;
      if (healthScore != null) {
        if (!Number.isInteger(healthScore) || healthScore < 0 || healthScore > 100) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: 'healthScore must be an integer between 0 and 100.'
          });
        }
        customHealthScore = healthScore;
      }

      let initialStatus = 'ACTIVE';
      if (status != null) {
        if (!ALLOWED_STATUSES.includes(status)) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`
          });
        }
        initialStatus = status;
      }

      // Health Score Calculation
      const initialHealthScore = customHealthScore !== undefined
      ? customHealthScore
      : calculateHealthScore(initialStatus, 0);

            // 6. Database Insertion + Auto-Schedule Standard Maintenance Program
      const baseHours = normalizedFlightHours ?? 0;
      const baseCycles = normalizedCycles ?? 0;
      const now = new Date();
      const addDays = (days) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      const nextMilestone = (interval) =>
        Math.ceil((baseHours + 1) / interval) * interval;

      const aircraft = await prisma.$transaction(async (tx) => {
        const createdAircraft = await tx.aircraft.create({
          data: {
            tailNumber: normalizedTailNumber,
            model: trimmedModel,
            manufacturer: trimmedManufacturer,
            serialNumber: normalizedSerialNumber,
            baseAirport: normalizedBaseAirport,
            status: initialStatus,
            healthScore: initialHealthScore,
            engineType: normalizedEngineType,
            yearManufactured: normalizedYear,
            icao24: normalizedIcao24,
            registration: normalizedRegistration,
            ...(normalizedFlightHours !== undefined && { totalFlightHours: normalizedFlightHours }),
            ...(normalizedCycles !== undefined && { totalCycles: normalizedCycles })
          }
        });

        await tx.maintenanceCheck.createMany({
          data: [
            {
              aircraftId: createdAircraft.id,
              checkType: 'LINE_CHECK',
              intervalHours: 48,
              dueAtHours: Number((baseHours + 48).toFixed(2)),
              dueDate: addDays(2),
              dueAtDate: addDays(2),
              status: 'SCHEDULED',
              estimatedDowntimeHours: 4,
              notes: 'Auto-scheduled 48-Hour Line Check'
            },
            {
              aircraftId: createdAircraft.id,
              checkType: 'A_CHECK',
              intervalHours: 500,
              dueAtHours: nextMilestone(500),
              dueAtCycles: baseCycles + 250,
              dueDate: addDays(30),
              dueAtDate: addDays(30),
              status: 'SCHEDULED',
              estimatedDowntimeHours: 24,
              notes: `Auto-scheduled A-Check (${nextMilestone(500)} FH)`
            },
            {
              aircraftId: createdAircraft.id,
              checkType: 'B_CHECK',
              intervalHours: 1500,
              dueAtHours: nextMilestone(1500),
              dueAtCycles: baseCycles + 750,
              dueDate: addDays(90),
              dueAtDate: addDays(90),
              status: 'SCHEDULED',
              estimatedDowntimeHours: 72,
              notes: `Auto-scheduled B-Check (${nextMilestone(1500)} FH)`
            },
            {
              aircraftId: createdAircraft.id,
              checkType: 'C_CHECK',
              intervalHours: 4000,
              dueAtHours: nextMilestone(4000),
              dueAtCycles: baseCycles + 2000,
              dueDate: addDays(365),
              dueAtDate: addDays(365),
              status: 'SCHEDULED',
              estimatedDowntimeHours: 168,
              notes: `Auto-scheduled C-Check (${nextMilestone(4000)} FH)`
            },
            {
              aircraftId: createdAircraft.id,
              checkType: 'D_CHECK',
              intervalHours: 25000,
              dueAtHours: nextMilestone(25000),
              dueAtCycles: baseCycles + 12500,
              dueDate: addDays(1825),
              dueAtDate: addDays(1825),
              status: 'SCHEDULED',
              estimatedDowntimeHours: 720,
              notes: `Auto-scheduled D-Check (${nextMilestone(25000)} FH)`
            }
          ]
        });

        return createdAircraft;
      });

      return res.status(201).json({
        status: 'SUCCESS',
        message: 'Aircraft onboarded with standard maintenance schedule.',
        data: aircraft
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = error.meta?.target;
        return res.status(409).json({
          status: 'CONFLICT',
          message: 'An aircraft with the provided unique field already exists.',
          fields: Array.isArray(target) ? target : target ? [target] : []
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

            const trimmedReason = typeof reason === 'string' ? reason.trim() : '';

      if (requestedStatus === 'GROUNDED' && trimmedReason.length < 5) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'A grounding reason (minimum 5 characters) is required when setting status to GROUNDED.'
        });
      }

      if (trimmedReason.length > 500) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'Reason cannot exceed 500 characters.'
        });
      }

      const updateData = {
        status: requestedStatus,
        ...(requestedStatus === 'RETIRED' ? { retiredAt: new Date() } : {}),
        ...(requestedStatus === 'GROUNDED'
          ? {
              groundedReason: trimmedReason,
              groundedAt: new Date()
            }
          : {}),
        ...(aircraft.status === 'GROUNDED' && requestedStatus !== 'GROUNDED'
          ? {
              groundedReason: null,
              groundedAt: null
            }
          : {}),
        ...(aircraft.status === 'IN_MAINTENANCE' && requestedStatus !== 'IN_MAINTENANCE'
          ? {
              activeMaintenanceWorkOrderId: null,
              activeMaintenanceWoNumber: null
            }
          : {})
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

// // ============================================================================
// // 5. GET FLIGHT HISTORY FOR A SPECIFIC AIRCRAFT
// // Supports: Search, Filtering and Pagination
// // Route: GET /api/fleet/aircraft/:id/flight-logs
// // ============================================================================
// router.get('/:id/flight-logs', requireAuth, async (req, res) => {
//   try {
//     const { id } = req.params;

//     const {
//       page = '1',
//       limit = '10',
//       flightNumber,
//       route,
//       origin,
//       destination,
//       source,
//       startDate,
//       endDate
//     } = req.query;

//     // Step 1: Validate aircraft ID
//     if (!id || !id.trim()) {
//       return res.status(400).json({
//         status: 'VALIDATION_ERROR',
//         message: 'Aircraft ID is required in URL.'
//       });
//     }

//     // Step 2: Validate pagination parameters
//     const pageNumber = Number(page);
//     const pageSize = Number(limit);

//     if (
//       typeof page !== 'string' ||
//       typeof limit !== 'string' ||
//       !Number.isInteger(pageNumber) ||
//       pageNumber < 1 ||
//       !Number.isInteger(pageSize) ||
//       pageSize < 1 ||
//       pageSize > 100
//     ) {
//       return res.status(400).json({
//         status: 'VALIDATION_ERROR',
//         message: 'page must be a positive integer and limit must be between 1 and 100.'
//       });
//     }

//     // Step 3: Validate source
//     if (
//       source !== undefined &&
//       (
//         typeof source !== 'string' ||
//         !['MANUAL', 'TRACKING'].includes(source.trim().toUpperCase())
//       )
//     ) {
//       return res.status(400).json({
//         status: 'VALIDATION_ERROR',
//         message: 'source must be either MANUAL or TRACKING.'
//       });
//     }

//     // Step 4: Validate date format (YYYY-MM-DD)
//     const isValidDate = (value) => {
//       if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
//         return false;
//       }

//       const date = new Date(`${value}T00:00:00.000Z`);

//       return (
//         !Number.isNaN(date.getTime()) &&
//         date.toISOString().slice(0, 10) === value
//       );
//     };

//     if (
//       (startDate !== undefined && !isValidDate(startDate)) ||
//       (endDate !== undefined && !isValidDate(endDate))
//     ) {
//       return res.status(400).json({
//         status: 'VALIDATION_ERROR',
//         message: 'startDate and endDate must use a valid YYYY-MM-DD date format.'
//       });
//     }

//     if (
//       startDate !== undefined &&
//       endDate !== undefined &&
//       startDate > endDate
//     ) {
//       return res.status(400).json({
//         status: 'VALIDATION_ERROR',
//         message: 'startDate cannot be later than endDate.'
//       });
//     }
//     // Step 5: Check whether the aircraft exists (supports UUID or Tail Number)
//     const normalizedIdentifier = id.trim();
//     const aircraft = await prisma.aircraft.findFirst({
//       where: {
//         OR: [
//           { id: normalizedIdentifier },
//           { tailNumber: normalizedIdentifier.toUpperCase() }
//         ]
//       },
//       select: {
//         id: true,
//         tailNumber: true
//       }
//     });

//     if (!aircraft) {
//       return res.status(404).json({
//         status: 'NOT_FOUND',
//         message: 'Aircraft not found.'
//       });
//     }

//     // Step 6: Build dynamic Prisma filter
//     const where = {
//       aircraftId: aircraft.id
//     };

//     if (flightNumber && typeof flightNumber === 'string' && flightNumber.trim()) {
//       where.flightNumber = {
//         contains: flightNumber.trim(),
//         mode: 'insensitive'
//       };
//     }

//     if (route && typeof route === 'string' && route.trim()) {
//       where.route = {
//         contains: route.trim(),
//         mode: 'insensitive'
//       };
//     }

//     if (origin && typeof origin === 'string' && origin.trim()) {
//       where.origin = {
//         equals: origin.trim(),
//         mode: 'insensitive'
//       };
//     }

//     if (destination && typeof destination === 'string' && destination.trim()) {
//       where.destination = {
//         equals: destination.trim(),
//         mode: 'insensitive'
//       };
//     }

//     if (source) {
//       where.source = source.trim().toUpperCase();
//     }

//     // Step 7: Build flight date range filter
//     if (startDate || endDate) {
//       where.flightDate = {};

//       if (startDate) {
//         where.flightDate.gte = new Date(`${startDate}T00:00:00.000Z`);
//       }

//       if (endDate) {
//         const endExclusive = new Date(`${endDate}T00:00:00.000Z`);
//         endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

//         where.flightDate.lt = endExclusive;
//       }
//     }

//     // Step 8: Calculate pagination offset
//     const skip = (pageNumber - 1) * pageSize;

//     // Step 9: Retrieve filtered flight logs and total count
//     const [flightLogs, totalRecords] = await Promise.all([
//       prisma.flightLog.findMany({
//         where,
//         skip,
//         take: pageSize,
//         orderBy: [
//           { flightDate: 'desc' },
//           { createdAt: 'desc' },
//           { id: 'desc' }
//         ]
//       }),

//       prisma.flightLog.count({
//         where
//       })
//     ]);

//     // Step 10: Return filtered and paginated results
//     return res.status(200).json({
//       status: 'SUCCESS',
//       message: `Flight history retrieved successfully for ${aircraft.tailNumber}.`,
//       data: {
//         aircraft: {
//           id: aircraft.id,
//           tailNumber: aircraft.tailNumber
//         },
//         flightLogs
//       },
//       filters: {
//         flightNumber: flightNumber || null,
//         route: route || null,
//         origin: origin || null,
//         destination: destination || null,
//         source: source ? source.trim().toUpperCase() : null,
//         startDate: startDate || null,
//         endDate: endDate || null
//       },
//       pagination: {
//         page: pageNumber,
//         limit: pageSize,
//         totalRecords,
//         totalPages: Math.ceil(totalRecords / pageSize)
//       }
//     });

//   } catch (error) {
//     console.error('Flight history retrieval failed:', error);

//     return res.status(500).json({
//       status: 'ERROR',
//       message: 'Unable to retrieve flight history at this time.'
//     });
//   }
// });

// // ============================================================================
// // 6. RECORD FLIGHT LOG FOR AIRCRAFT
// // Route: POST /api/fleet/aircraft/:id/flight-logs
// // ============================================================================
// router.post(
//   '/:id/flight-logs',
//   requireAuth,
//   requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN']),
//   async (req, res) => {
//     try {
//       const { id } = req.params;
//       const {
//         flightNumber,
//         route,
//         origin,
//         destination,
//         flightHours,
//         cycles = 1,
//         flightDate,
//         departedAt,
//         arrivedAt,
//         source
//       } = req.body;

//       if (typeof route !== 'string' || !route.trim()) {
//         return res.status(400).json({
//           status: 'VALIDATION_ERROR',
//           message: 'route must be a non-empty string.'
//         });
//       }

//       if (
//         typeof flightHours !== 'number' ||
//         !Number.isFinite(flightHours) ||
//         flightHours <= 0 ||
//         flightHours >= 1000
//       ) {
//         return res.status(400).json({
//           status: 'VALIDATION_ERROR',
//           message: 'flightHours must be a positive number below 1000.'
//         });
//       }

//       if (!Number.isInteger(cycles) || cycles < 0) {
//         return res.status(400).json({
//           status: 'VALIDATION_ERROR',
//           message: 'cycles must be a non-negative integer.'
//         });
//       }

//       const parsedFlightDate = new Date(flightDate);

//       if (
//         typeof flightDate !== 'string' ||
//         !flightDate.trim() ||
//         Number.isNaN(parsedFlightDate.getTime())
//       ) {
//         return res.status(400).json({
//           status: 'VALIDATION_ERROR',
//           message: 'flightDate must be a valid date string.'
//         });
//       }

//       let parsedDepartedAt;
//       if (departedAt !== undefined && departedAt !== null) {
//         parsedDepartedAt = new Date(departedAt);
//         if (
//           typeof departedAt !== 'string' ||
//           !departedAt.trim() ||
//           Number.isNaN(parsedDepartedAt.getTime())
//         ) {
//           return res.status(400).json({
//             status: 'VALIDATION_ERROR',
//             message: 'departedAt must be a valid date string.'
//           });
//         }
//       }

//       let parsedArrivedAt;

//       if (arrivedAt !== undefined && arrivedAt !== null) {
//         parsedArrivedAt = new Date(arrivedAt);

//         if (
//           typeof arrivedAt !== 'string' ||
//           !arrivedAt.trim() ||
//           Number.isNaN(parsedArrivedAt.getTime())
//         ) {
//           return res.status(400).json({
//             status: 'VALIDATION_ERROR',
//             message: 'arrivedAt must be a valid date string.'
//           });
//         }
//       }

//       const allowedSources = ['MANUAL', 'ACARS', 'IMPORT'];
//       if (source !== undefined && !allowedSources.includes(source)) {
//         return res.status(400).json({
//           status: 'VALIDATION_ERROR',
//           message: `source must be one of: ${allowedSources.join(', ')}.`
//         });
//       }

//       for (const [field, value] of Object.entries({ flightNumber, origin, destination })) {
//         if (value !== undefined && value !== null && (typeof value !== 'string' || !value.trim())) {
//           return res.status(400).json({
//             status: 'VALIDATION_ERROR',
//             message: `${field} must be a non-empty string when provided.`
//           });
//         }
//       }

//       const aircraft = await prisma.aircraft.findUnique({
//         where: { id },
//         select: { id: true, tailNumber: true }
//       });

//       if (!aircraft) {
//         return res.status(404).json({
//           status: 'NOT_FOUND',
//           message: 'Aircraft not found.'
//         });
//       }

//       const result = await prisma.$transaction(async (tx) => {
//         const flightLog = await tx.flightLog.create({
//           data: {
//             aircraftId: aircraft.id,
//             route: route.trim(),
//             flightHours,
//             cycles,
//             flightDate: parsedFlightDate,
//             ...(flightNumber !== undefined && { flightNumber: flightNumber.trim() }),
//             ...(origin !== undefined && { origin: origin.trim() }),
//             ...(destination !== undefined && { destination: destination.trim() }),
//             ...(parsedDepartedAt && { departedAt: parsedDepartedAt }),
//             ...(parsedArrivedAt && { arrivedAt: parsedArrivedAt }),
//             ...(source !== undefined && { source })
//           }
//         });

//         await tx.aircraft.update({
//           where: { id: aircraft.id },
//           data: {
//             totalFlightHours: { increment: flightHours },
//             totalCycles: { increment: cycles }
//           }
//         });

//                 const maintenanceDueResult = await updateAircraftMaintenanceDueStatus(
//           aircraft.id,
//           tx
//         );

//         const health = await recalculateAircraftHealth(aircraft.id, tx);

//         return {
//           flightLog,
//           aircraft: {
//             id: health.id,
//             tailNumber: health.tailNumber,
//             status: health.status,
//             healthScore: health.healthScore,
//             overdueCheckCount: health.overdueCheckCount
//           },
//           maintenanceAlerts: {
//             evaluated: true,
//             checksUpdatedCount: maintenanceDueResult.updatedChecksCount,
//             triggeredChecks: maintenanceDueResult.transitions
//           }
//         };
//       });

//       let autoWorkOrders = [];
//       if (result?.aircraft?.id) {
//         autoWorkOrders = await triggerAutoWorkOrdersForDueChecks(result.aircraft.id);
//       }

//       return res.status(201).json({
//         status: 'SUCCESS',
//         message: 'Flight log recorded and maintenance thresholds evaluated successfully.',
//         data: {
//           ...result,
//           autoWorkOrders
//         }
//       });
//     } catch (error) {
//       console.error('Flight log creation failed:', error);
//       return res.status(500).json({
//         status: 'ERROR',
//         message: 'Unable to record flight log at this time.'
//       });
//     }
//   }
// );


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