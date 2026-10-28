
const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../prisma');

const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');

const router = express.Router();

const ALLOWED_CHECK_TYPES = [
  'LINE',
  'LINE_CHECK',
  'A_CHECK',
  'B_CHECK',
  'C_CHECK',
  'D_CHECK',
  'ENGINE_INSPECTION',
  'COMPONENT_REPLACEMENT'
];

// POST /api/fleet/maintenance
// Schedule a maintenance check for an aircraft.
router.post(
  '/',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN']),
  async (req, res) => {
    try {
      const {
        aircraftId,
        checkType,
        intervalHours,
        dueAtHours,
        dueAtCycles,
        dueAtDate,
        dueDate,
        estimatedDowntimeHours,
        notes
      } = req.body;

      if (
        typeof aircraftId !== 'string' ||
        aircraftId.trim() === ''
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'aircraftId is required.'
        });
      }

      if (
        typeof checkType !== 'string' ||
        !ALLOWED_CHECK_TYPES.includes(checkType)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: `checkType must be one of: ${ALLOWED_CHECK_TYPES.join(', ')}.`
        });
      }

      const optionalNumbers = [
        ['intervalHours', intervalHours],
        ['dueAtHours', dueAtHours],
        ['dueAtCycles', dueAtCycles],
        ['estimatedDowntimeHours', estimatedDowntimeHours]
      ];

      for (const [field, value] of optionalNumbers) {
        if (value === undefined || value === null) continue;

        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < 0
        ) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: `${field} must be a non-negative number.`
          });
        }
      }

      if (
        dueAtCycles !== undefined &&
        dueAtCycles !== null &&
        !Number.isInteger(dueAtCycles)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'dueAtCycles must be an integer.'
        });
      }

      if (
        estimatedDowntimeHours !== undefined &&
        estimatedDowntimeHours !== null &&
        !Number.isInteger(estimatedDowntimeHours)
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'estimatedDowntimeHours must be an integer.'
        });
      }

      for (const [field, value] of [
        ['dueAtDate', dueAtDate],
        ['dueDate', dueDate]
      ]) {
        if (value === undefined || value === null) continue;

        if (
          typeof value !== 'string' ||
          value.trim() === '' ||
          Number.isNaN(Date.parse(value))
        ) {
          return res.status(400).json({
            status: 'VALIDATION_ERROR',
            message: `${field} must be a valid date string.`
          });
        }
      }

      if (
        notes !== undefined &&
        notes !== null &&
        typeof notes !== 'string'
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'notes must be a string.'
        });
      }

      const aircraft = await prisma.aircraft.findUnique({
        where: { id: aircraftId.trim() },
        select: { id: true, tailNumber: true }
      });

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }

      const maintenanceCheck = await prisma.maintenanceCheck.create({
        data: {
          aircraftId: aircraft.id,
          checkType,
          intervalHours:
            intervalHours === undefined || intervalHours === null
              ? null
              : new Prisma.Decimal(intervalHours),
          dueAtHours:
            dueAtHours === undefined || dueAtHours === null
              ? null
              : new Prisma.Decimal(dueAtHours),
          dueAtCycles: dueAtCycles ?? null,
          dueAtDate: dueAtDate ? new Date(dueAtDate) : null,
          dueDate: dueDate ? new Date(dueDate) : null,
          estimatedDowntimeHours: estimatedDowntimeHours ?? null,
          notes: notes?.trim() || null
        },
        include: {
          aircraft: {
            select: {
              id: true,
              tailNumber: true
            }
          }
        }
      });

      return res.status(201).json({
        status: 'SUCCESS',
        message: 'Maintenance check scheduled successfully.',
        data: maintenanceCheck
      });
    } catch (error) {
      console.error('Maintenance check scheduling failed:', error);

      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to schedule maintenance check at this time.'
      });
    }
  }
);

/**
 * GET /api/fleet/maintenance/aircraft/:aircraftId/remaining-hours
 *
 * Calculate remaining flight hours for an aircraft's maintenance checks.
 * This endpoint is read-only; it does not update maintenance statuses.
 */
router.get(
  '/aircraft/:aircraftId/remaining-hours',
  requireAuth,
  async (req, res) => {
    try {
      const { aircraftId } = req.params;

      if (!aircraftId || !aircraftId.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'aircraftId is required.'
        });
      }

      const aircraft = await prisma.aircraft.findUnique({
        where: { id: aircraftId.trim() },
        select: {
          id: true,
          tailNumber: true,
          totalFlightHours: true,
          maintenanceChecks: {
            where: {
              status: { not: 'COMPLETED' }
            },
            orderBy: {
              createdAt: 'desc'
            }
          }
        }
      });

      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Aircraft not found.'
        });
      }

      const currentFlightHours = Number(
        aircraft.totalFlightHours
      );

      const maintenanceChecks = aircraft.maintenanceChecks.map(
        (check) => {
          const dueAtHours =
            check.dueAtHours === null
              ? null
              : Number(check.dueAtHours);

          const remainingHours =
            dueAtHours === null
              ? null
              : Number(
                  (
                    dueAtHours - currentFlightHours
                  ).toFixed(2)
                );

          return {
            id: check.id,
            checkType: check.checkType,
            status: check.status,
            currentFlightHours,
            dueAtHours,
            remainingHours,
            hoursUntilDue:
              remainingHours === null
                ? null
                : Math.max(remainingHours, 0),
            hoursPastDue:
              remainingHours === null
                ? null
                : Math.max(-remainingHours, 0)
          };
        }
      );

      return res.status(200).json({
        status: 'SUCCESS',
        message: 'Remaining maintenance hours calculated successfully.',
        data: {
          aircraftId: aircraft.id,
          tailNumber: aircraft.tailNumber,
          currentFlightHours,
          maintenanceChecks
        }
      });
    } catch (error) {
      console.error(
        'Remaining maintenance hours calculation failed:',
        error
      );

      return res.status(500).json({
        status: 'ERROR',
        message: 'Unable to calculate remaining maintenance hours.'
      });
    }
  }
);

module.exports = router;
