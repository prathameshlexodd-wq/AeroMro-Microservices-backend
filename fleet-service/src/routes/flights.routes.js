
const express = require('express');
const prisma = require('../prisma');
const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');
const {
  recalculateAircraftHealth
} = require('../services/aircraftHealth.service');

const router = express.Router();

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

      // Validate aircraft ID.
      if (
        typeof aircraftId !== 'string' ||
        !aircraftId.trim()
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'aircraftId is required.'
        });
      }

      // Validate route.
      if (typeof route !== 'string' || !route.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'route must be a non-empty string.'
        });
      }

      // Validate flight hours.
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

      // Verify that the aircraft exists.
      const aircraft = await prisma.aircraft.findUnique({
        where: { id: aircraftId.trim() },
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

      // Create the flight and update aircraft totals atomically.
      const result = await prisma.$transaction(async (tx) => {
        const flightLog = await tx.flightLog.create({
          data: {
            aircraftId: aircraft.id,
            route: route.trim(),
            flightHours,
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
            totalFlightHours: { increment: flightHours },
            totalCycles: { increment: cycles }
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
        message: 'Flight recorded successfully.',
        data: result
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

module.exports = router;
