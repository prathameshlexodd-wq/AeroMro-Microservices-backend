
const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../prisma');
const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');
const { validateStatusTransition } = require('../middleware/statusGuard');
const router = express.Router();

const ALLOWED_STATUSES = [
  'ACTIVE',
  'IN_MAINTENANCE',
  'GROUNDED',
  'RETIRED'
];

router.get('/', requireAuth, async (req, res) => {
  try {
    const { page = '1', limit = '10', status } = req.query;

    // Validate pagination parameters.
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

    // Validate the optional aircraft status.
    if (
      status !== undefined &&
      (
        typeof status !== 'string' ||
        !ALLOWED_STATUSES.includes(status)
      )
    ) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`
      });
    }

    const skip = (pageNumber - 1) * pageSize;

    // Apply the status filter only when supplied.
    const where = status ? { status } : {};

    // Fetch records and count matching records.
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
        healthScore,
        icao24,
        registration
      } = req.body;

      // Validate required fields
      const requiredFields = {
        tailNumber,
        model,
        manufacturer,
        serialNumber,
        baseAirport
      };

      const missingFields = Object.entries(requiredFields)
        .filter(([, value]) =>
          typeof value !== 'string' || !value.trim()
        )
        .map(([field]) => field);

      if (missingFields.length > 0) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Required fields are missing or invalid.',
          fields: missingFields
        });
      }

      // Normalize fields
      const normalizedTailNumber = tailNumber.trim().toUpperCase();
      const normalizedSerialNumber = serialNumber.trim();
      const normalizedBaseAirport = baseAirport.trim().toUpperCase();

      // Tail number must be uppercase alphanumeric after normalization.
      // Confirm the exact registration format with Developer 2.
      if (!/^[A-Z0-9-]+$/.test(normalizedTailNumber)) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Tail number may contain only letters, numbers, and hyphens.'
        });
      }

      // Base airport must be a three-letter IATA code.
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
        (
          typeof totalFlightHours !== 'number' ||
          !Number.isFinite(totalFlightHours) ||
          totalFlightHours < 0
        )
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'totalFlightHours must be a non-negative number.'
        });
      }

      if (
        totalCycles !== undefined &&
        (
          !Number.isInteger(totalCycles) ||
          totalCycles < 0
        )
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'totalCycles must be a non-negative integer.'
        });
      }

      if (
        healthScore !== undefined &&
        (
          !Number.isInteger(healthScore) ||
          healthScore < 0 ||
          healthScore > 100
        )
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'healthScore must be an integer between 0 and 100.'
        });
      }

      if (
        status !== undefined &&
        !ALLOWED_STATUSES.includes(status)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`
        });
      }

      if (
        yearManufactured !== undefined &&
        (
          !Number.isInteger(yearManufactured) ||
          yearManufactured < 1900 ||
          yearManufactured > new Date().getFullYear() + 1
        )
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'yearManufactured must be a valid year.'
        });
      }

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
          ...(status !== undefined && { status }),
          ...(healthScore !== undefined && { healthScore }),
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
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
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
// 4. FLEET STATUS TRANSITION API
// Route: PATCH /api/fleet/aircraft/:id/status
// ============================================================================
router.patch(
  '/:id/status',
  requireRole(['ADMIN', 'MANAGER']),
  validateStatusTransition,
  async (req, res) => {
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

      const updatedAircraft = await prisma.aircraft.update({
        where: { id: targetAircraft.id },
        data: updateData
      });

      return res.status(200).json({
        status: 'SUCCESS',
        message: `Aircraft ${updatedAircraft.tailNumber} status successfully changed to ${nextStatus}`,
        previousStatus: targetAircraft.status,
        currentStatus: updatedAircraft.status,
        reason: reason || 'Routine operational update',
        data: updatedAircraft,
        aircraft: updatedAircraft // Backwards compatibility
      });
    } catch (error) {
      console.error('[Fleet Service] Status update error:', error);
      return res.status(500).json({
        status: 'SERVER_ERROR',
        message: 'Failed to update aircraft status.'
      });
    }
  }
);


































module.exports = router;
