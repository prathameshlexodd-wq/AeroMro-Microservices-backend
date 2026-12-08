
const express = require('express');
const prisma = require('../prisma');
const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');
const {
  recalculateAircraftHealth
} = require('../services/aircraftHealth.service');

const {
  updateAircraftMaintenanceDueStatus,
  triggerAutoWorkOrdersForDueChecks
} = require('../services/maintenanceDueEngine.service');



const router = express.Router();

// ========================================
// day 20 (dev2) : validation constraints and helpers
//==================================================================
// Standard IATA 3-letter airport pair format (e.g., DEL-BOM, BOM-BLR)
const IATA_ROUTE_REGEX = /^[A-Z]{3}-[A-Z]{3}$/;
const MIN_FLIGHT_HOURS = 0.1;   // Minimum 6 minutes flight leg
const MAX_FLIGHT_HOURS = 24.0;  // Maximum realistic duration for a single commercial leg
/**
 * Validates and normalizes IATA route string (e.g. "del-bom" -> "DEL-BOM")
 * @param {string} route 
 * @returns {{ isValid: boolean, normalizedRoute?: string, origin?: string, destination?: string, error?: string }}
 */
function validateAndNormalizeRoute(route) {
  if (typeof route !== 'string' || !route.trim()) {
    return { isValid: false, error: 'route is required and must be a string.' };
  }
  const normalized = route.trim().toUpperCase();
  if (!IATA_ROUTE_REGEX.test(normalized)) {
    return {
      isValid: false,
      error: `Invalid route format '${route}'. Route must follow standard IATA format 'AAA-BBB' (e.g. 'DEL-BOM').`
    };
  }
  const [origin, destination] = normalized.split('-');
  if (origin === destination) {
    return {
      isValid: false,
      error: `Origin and destination airports cannot be identical ('${origin}-${destination}').`
    };
  }
  return { isValid: true, normalizedRoute: normalized, origin, destination };
}
/**
 * Validates positive flight-hour values and precision
 * @param {number} hours 
 * @returns {{ isValid: boolean, normalizedHours?: number, error?: string }}
 */
function validateFlightHours(hours) {
  if (typeof hours !== 'number' || !Number.isFinite(hours)) {
    return { isValid: false, error: 'flightHours must be a valid numeric value.' };
  }
  if (hours < MIN_FLIGHT_HOURS || hours > MAX_FLIGHT_HOURS) {
    return {
      isValid: false,
      error: `flightHours must be a positive value between ${MIN_FLIGHT_HOURS} and ${MAX_FLIGHT_HOURS} hours.`
    };
  }
  // Round to max 2 decimal places to match database Decimal(5, 2)
  const normalizedHours = Math.round(hours * 100) / 100;
  return { isValid: true, normalizedHours };
}






















// POST /api/fleet/flights
// Record a completed flight leg.
router.post(
  '/',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN']),
  async (req, res) => {
    try {
      const {
        aircraftId,
        tailNumber,
        aircraftTail,
        flightNumber,
        route,
        origin,
        destination,
        flightHours,
        cycles = 1,
        flightDate,
        departedAt,
        arrivedAt,
        source = 'MANUAL'
      } = req.body || {};

          // Validate aircraft ID or tail number.
      const rawIdentifier = aircraftId ?? tailNumber ?? aircraftTail;
      if (
        typeof rawIdentifier !== 'string' ||
        !rawIdentifier.trim()
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'aircraftId or tailNumber is required.'
        });
      }

      // ============================================================================
      // DAY 20 (Dev 2): VALIDATE ROUTE FORMAT (IATA: DEL-BOM)
      // ============================================================================
      const routeValidation = validateAndNormalizeRoute(route);
      if (!routeValidation.isValid) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: routeValidation.error
        });
      }
      const finalRoute = routeValidation.normalizedRoute;

      // ============================================================================
      // DAY 20 (Dev 2): VALIDATE POSITIVE FLIGHT HOURS (0.1 to 24.0)
      // ============================================================================
      const hoursValidation = validateFlightHours(flightHours);
      if (!hoursValidation.isValid) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: hoursValidation.error
        });
      }
      const finalFlightHours = hoursValidation.normalizedHours;

      // Validate cycles.
      if (!Number.isInteger(cycles) || cycles < 0) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'cycles must be a non-negative integer.'
        });
      }

      // Validate flight date.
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

      // Validate optional departure and arrival times.
      let parsedDepartedAt;
      let parsedArrivedAt;

      for (const [field, value] of [
        ['departedAt', departedAt],
        ['arrivedAt', arrivedAt]
      ]) {
        if (value !== undefined && value !== null) {
          const parsedDate = new Date(value);

          if (
            typeof value !== 'string' ||
            !value.trim() ||
            Number.isNaN(parsedDate.getTime())
          ) {
            return res.status(400).json({
              status: 'VALIDATION_ERROR',
              message: `${field} must be a valid date string.`
            });
          }

          if (field === 'departedAt') {
            parsedDepartedAt = parsedDate;
          } else {
            parsedArrivedAt = parsedDate;
          }
        }
      }

      // If both timestamps exist, arrival must not precede departure.
      if (
        parsedDepartedAt &&
        parsedArrivedAt &&
        parsedArrivedAt < parsedDepartedAt
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'arrivedAt must not be earlier than departedAt.'
        });
      }

      // Validate optional text fields.
      for (const [field, value] of Object.entries({
        flightNumber,
        origin,
        destination
      })) {
        if (
          value !== undefined &&
          value !== null &&
          (typeof value !== 'string' || !value.trim())
        ) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: `${field} must be a non-empty string when provided.`
          });
        }
      }

      // Keep source compatible with the existing Prisma enum.
      const allowedSources = ['MANUAL', 'TRACKING'];

      if (!allowedSources.includes(source)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `source must be one of: ${allowedSources.join(', ')}.`
        });
      }

      // Verify that the aircraft exists (supports UUID or tail number).
      const trimmedIdentifier = rawIdentifier.trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmedIdentifier);

      const aircraft = await prisma.aircraft.findUnique({
        where: isUuid
          ? { id: trimmedIdentifier }
          : { tailNumber: trimmedIdentifier.toUpperCase() },
        select: {
          id: true,
          tailNumber: true,
          status: true,
        }
      });

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }
       //  DAY 25 SAFETY GUARD: Grounded or Retired planes cannot fly!
      if (aircraft.status === 'GROUNDED' || aircraft.status === 'RETIRED') {
        return res.status(400).json({
          status: 'OPERATIONAL_ERROR',
          message: `Cannot log flight: Aircraft ${aircraft.tailNumber} is currently ${aircraft.status}. Only ACTIVE or IN_MAINTENANCE test flights are permitted.`
        });
      }

      // Create the flight and update aircraft totals atomically.
      const result = await prisma.$transaction(async (tx) => {
        const flightLog = await tx.flightLog.create({
          data: {
            aircraftId: aircraft.id,
            route: finalRoute,
            flightHours: finalFlightHours,
            cycles,
            flightDate: parsedFlightDate,
            source,
            ...(flightNumber !== undefined && {
              flightNumber: flightNumber.trim()
            }),
            ...(origin !== undefined && {
              origin: origin.trim()
            }),
            ...(destination !== undefined && {
              destination: destination.trim()
            }),
            ...(parsedDepartedAt && {
              departedAt: parsedDepartedAt
            }),
            ...(parsedArrivedAt && {
              arrivedAt: parsedArrivedAt
            })
          }
        });

        await tx.aircraft.update({
          where: { id: aircraft.id },
          data: {
            totalFlightHours: { increment: finalFlightHours },
            totalCycles: { increment: cycles }
          }
        });

        // DAY 21 (Dev 2): Evaluate maintenance thresholds and mark checks DUE
        const maintenanceDueResult = await updateAircraftMaintenanceDueStatus(
          aircraft.id,
          tx
        );

        const health = await recalculateAircraftHealth(
          aircraft.id,
          tx
        );

        return {
          flightLog,
          aircraft: {
            id: health.id,
            tailNumber: health.tailNumber,
            status: health.status,
            healthScore: health.healthScore,
            overdueCheckCount: health.overdueCheckCount
          },
          maintenanceAlerts: {
            evaluated: true,
            checksUpdatedCount: maintenanceDueResult.updatedChecksCount,
            triggeredChecks: maintenanceDueResult.transitions
          
          }
          
        };
      });
        // DAY 42: Auto-trigger Work Order in wo-service after transaction commits
   let autoWorkOrders = [];
   if (result?.aircraft?.id) {
     autoWorkOrders = await triggerAutoWorkOrdersForDueChecks(result.aircraft.id);
   }

      return res.status(201).json({
        status: 'SUCCESS',
        message: 'Flight logged and maintenance thresholds evaluated successfully.',
        data: {
          ...result,
          autoWorkOrders
        }
      });
    } catch (error) {
      console.error('Flight creation failed:', error);

      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to record flight at this time.'
      });
    }
  }
);

// ============================================================================
// Helper: Flexible Date Parser (Accepts YYYY-MM-DD or ISO Timestamps)
// ============================================================================
function parseDateFilter(dateStr, isEndOfDay = false) {
  if (typeof dateStr !== 'string' || !dateStr.trim()) {
    return { isValid: false, error: 'Date must be a non-empty string.' };
  }
  const trimmed = dateStr.trim();
  let dateObj;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    dateObj = new Date(trimmed + (isEndOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'));
  } else {
    dateObj = new Date(trimmed);
  }

  if (Number.isNaN(dateObj.getTime())) {
    return {
      isValid: false,
      error: `Invalid date format '${dateStr}'. Expected 'YYYY-MM-DD' or ISO timestamp.`
    };
  }
  return { isValid: true, date: dateObj };
}

// ============================================================================
// DAY 22 (Dev 1): GLOBAL FLIGHT HISTORY & SEARCH API
// Route: GET /api/fleet/flights
// Filters: tailNumber, route, flightNumber, origin, destination, startDate, endDate, source
// Pagination: page (default 1), limit (default 10)
// ============================================================================
router.get('/', requireAuth, async (req, res) => {
  try {
    const {
      page = '1',
      limit = '10',
      tailNumber,
      aircraftTailNumber,
      aircraftId,
      flightNumber,
      route,
      origin,
      destination,
      source,
      startDate,
      endDate,
      sortBy = 'flightDate',
      sortOrder = 'desc'
    } = req.query;

    // 1. Pagination Validation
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

    // 2. Validate Source (if provided)
    if (
      source !== undefined &&
      (typeof source !== 'string' || !['MANUAL', 'TRACKING'].includes(source.trim().toUpperCase()))
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'source must be either MANUAL or TRACKING.'
      });
    }

    // 3. Build Prisma Query
    const where = {};

    // Tail Number filter (via aircraft relation)
    const effectiveTail = tailNumber || aircraftTailNumber;
    if (typeof effectiveTail === 'string' && effectiveTail.trim()) {
      where.aircraft = {
        tailNumber: {
          contains: effectiveTail.trim().toUpperCase(),
          mode: 'insensitive'
        }
      };
    }

    // Direct aircraft UUID filter (optional)
    if (typeof aircraftId === 'string' && aircraftId.trim()) {
      where.aircraftId = aircraftId.trim();
    }

    // Route filter (e.g. DEL-BOM or BOM)
    if (typeof route === 'string' && route.trim()) {
      where.route = {
        contains: route.trim().toUpperCase(),
        mode: 'insensitive'
      };
    }

    // Flight Number
    if (typeof flightNumber === 'string' && flightNumber.trim()) {
      where.flightNumber = {
        contains: flightNumber.trim(),
        mode: 'insensitive'
      };
    }

    // Origin airport
    if (typeof origin === 'string' && origin.trim()) {
      where.origin = {
        equals: origin.trim().toUpperCase(),
        mode: 'insensitive'
      };
    }

    // Destination airport
    if (typeof destination === 'string' && destination.trim()) {
      where.destination = {
        equals: destination.trim().toUpperCase(),
        mode: 'insensitive'
      };
    }

    // Source (MANUAL / TRACKING)
    if (source) {
      where.source = source.trim().toUpperCase();
    }

    // Date Range Filters
    let parsedStartDate;
    let parsedEndDate;

    if (startDate) {
      const parsed = parseDateFilter(startDate, false);
      if (!parsed.isValid) {
        return res.status(400).json({ status: 'VALIDATION_ERROR', message: `startDate: ${parsed.error}` });
      }
      parsedStartDate = parsed.date;
    }

    if (endDate) {
      const parsed = parseDateFilter(endDate, true);
      if (!parsed.isValid) {
        return res.status(400).json({ status: 'VALIDATION_ERROR', message: `endDate: ${parsed.error}` });
      }
      parsedEndDate = parsed.date;
    }

    if (parsedStartDate && parsedEndDate && parsedStartDate > parsedEndDate) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'startDate cannot be later than endDate.'
      });
    }

    if (parsedStartDate || parsedEndDate) {
      where.flightDate = {};
      if (parsedStartDate) where.flightDate.gte = parsedStartDate;
      if (parsedEndDate) where.flightDate.lte = parsedEndDate;
    }

    // 4. Sorting & Offset
    const allowedSortFields = ['flightDate', 'createdAt', 'flightHours', 'cycles'];
    const activeSortField = allowedSortFields.includes(sortBy) ? sortBy : 'flightDate';
    const activeSortOrder = ['asc', 'desc'].includes(String(sortOrder).toLowerCase())
      ? sortOrder.toLowerCase()
      : 'desc';

    const skip = (pageNumber - 1) * pageSize;

    // 5. Query DB (Parallel records + total count)
    const [flights, totalRecords] = await Promise.all([
      prisma.flightLog.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { [activeSortField]: activeSortOrder },
        include: {
          aircraft: {
            select: {
              id: true,
              tailNumber: true,
              model: true,
              manufacturer: true,
              baseAirport: true,
              status: true
            }
          }
        }
      }),
      prisma.flightLog.count({ where })
    ]);

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Flight history retrieved successfully.',
      data: flights,
      pagination: {
        page: pageNumber,
        limit: pageSize,
        totalRecords,
        totalPages: Math.ceil(totalRecords / pageSize)
      },
      filtersApplied: {
        tailNumber: effectiveTail?.trim() || null,
        aircraftId: aircraftId?.trim() || null,
        route: route?.trim() || null,
        flightNumber: flightNumber?.trim() || null,
        origin: origin?.trim() || null,
        destination: destination?.trim() || null,
        startDate: parsedStartDate ? parsedStartDate.toISOString() : null,
        endDate: parsedEndDate ? parsedEndDate.toISOString() : null,
        source: source ? source.trim().toUpperCase() : null
      }
    });
  } catch (error) {
    console.error('[Fleet Service] Flight history retrieval failed:', error);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve flight history at this time.'
    });
  }
});

// ============================================================================
// DAY 22 (Dev 2): LATEST 10 FLIGHTS FOR AN AIRCRAFT
// Route: GET /api/fleet/flights/:aircraftId/recent
// Supports either aircraft UUID or Tail Number in the :aircraftId URL param
// ============================================================================
router.get('/:aircraftId/recent', requireAuth, async (req, res) => {
  try {
    const { aircraftId } = req.params;

    if (!aircraftId || typeof aircraftId !== 'string' || !aircraftId.trim()) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'aircraftId parameter is required in URL.'
      });
    }

    const trimmedIdentifier = aircraftId.trim();

    // Find aircraft by either UUID id or tailNumber
    const aircraft = await prisma.aircraft.findFirst({
      where: {
        OR: [
          { id: trimmedIdentifier },
          { tailNumber: trimmedIdentifier.toUpperCase() }
        ]
      },
      select: {
        id: true,
        tailNumber: true,
        model: true,
        manufacturer: true,
        baseAirport: true,
        status: true,
        healthScore: true,
        totalFlightHours: true,
        totalCycles: true
      }
    });

    if (!aircraft) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Aircraft with ID or tail number ' + trimmedIdentifier + ' does not exist.'
      });
    }

    // Retrieve the latest 10 flights for this aircraft
    const recentFlights = await prisma.flightLog.findMany({
      where: {
        aircraftId: aircraft.id
      },
      take: 10,
      orderBy: [
        { flightDate: 'desc' },
        { createdAt: 'desc' }
      ],
      include: {
        aircraft: {
          select: {
            id: true,
            tailNumber: true,
            model: true,
            status: true
          }
        }
      }
    });

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Latest ' + recentFlights.length + ' flight(s) retrieved successfully for aircraft ' + aircraft.tailNumber + '.',
      aircraft,
      count: recentFlights.length,
      data: recentFlights
    });
  } catch (error) {
    console.error('[Fleet Service] Recent flights query failed:', error);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve recent flights at this time.'
    });
  }
});



module.exports = router;
