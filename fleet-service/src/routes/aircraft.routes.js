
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
  recalculateAircraftHealth
} = require('../services/aircraftHealth.service');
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

const ALLOWED_TRANSITIONS = {
  ACTIVE: ['IN_MAINTENANCE', 'GROUNDED', 'RETIRED'],
  IN_MAINTENANCE: ['ACTIVE', 'GROUNDED', 'RETIRED'],
  GROUNDED: ['ACTIVE', 'IN_MAINTENANCE', 'RETIRED'],
  RETIRED: []
};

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

      // The middleware has already looked up the aircraft.
      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }

      // Enforce the permitted transition matrix.
      const allowedNextStatuses =
        ALLOWED_TRANSITIONS[aircraft.status] || [];

      if (!allowedNextStatuses.includes(requestedStatus)) {
        return res.status(409).json({
          status: 'INVALID_STATUS_TRANSITION',
          message:
            `Cannot transition aircraft from ${aircraft.status} ` +
            `to ${requestedStatus}.`
        });
      }

      // Update status and record the retirement timestamp when applicable.
      const updateData = {
        status: requestedStatus,
        ...(requestedStatus === 'RETIRED'
          ? { retiredAt: new Date() }
          : {})
      };

      const updatedAircraft = await prisma.$transaction(
        async (tx) => {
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

          const healthScore = calculateHealthScore(
            requestedStatus,
            overdueCheckCount
          );

          return tx.aircraft.update({
            where: { id: aircraft.id },
            data: { healthScore }
          });
        }
      );

      return res.status(200).json({
        status: 'SUCCESS',
        message: 'Aircraft status updated successfully.',
        data: {
          ...updatedAircraft,
          previousStatus: aircraft.status,
          transitionReason: reason
        }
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

      const initialStatus = status ?? 'ACTIVE';

      const initialHealthScore = calculateHealthScore(
        initialStatus,
        0
      );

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
        source
      } = req.body;

      if (
        typeof route !== 'string' ||
        !route.trim()
      ) {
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

      if (
        !Number.isInteger(cycles) ||
        cycles < 0
      ) {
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

      const allowedSources = [
        'MANUAL',
        'ACARS',
        'IMPORT'
      ];

      if (
        source !== undefined &&
        !allowedSources.includes(source)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `source must be one of: ${allowedSources.join(', ')}.`
        });
      }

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

      const aircraft = await prisma.aircraft.findUnique({
        where: { id },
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

      const result = await prisma.$transaction(async (tx) => {
        const flightLog = await tx.flightLog.create({
          data: {
            aircraftId: aircraft.id,
            route: route.trim(),
            flightHours,
            cycles,
            flightDate: parsedFlightDate,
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
            ...(source !== undefined && { source })
          }
        });

        await tx.aircraft.update({
          where: { id: aircraft.id },
          data: {
            totalFlightHours: {
              increment: flightHours
            },
            totalCycles: {
              increment: cycles
            }
          }
        });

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

module.exports = router;
