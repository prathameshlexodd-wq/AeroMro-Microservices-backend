
const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../prisma');

const {
  requireAuth,
  requireRole
} = require('../middleware/authContext');

const {
  updateAircraftMaintenanceDueStatus,
  syncAllFleetDueStatuses
} = require('../services/maintenanceDueEngine.service');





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
        tailNumber,
        aircraftTail,
        checkType,
        intervalHours,
        dueAtHours,
        dueAtCycles,
        dueAtDate,
        dueDate,
        estimatedDowntimeHours,
        notes
      } = req.body;

            const rawIdentifier = aircraftId ?? tailNumber ?? aircraftTail;

               if (
        typeof rawIdentifier !== 'string' ||
        rawIdentifier.trim() === ''
      ) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'aircraftId or tailNumber is required.'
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

            const trimmedIdentifier = rawIdentifier.trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmedIdentifier);

      const aircraft = await prisma.aircraft.findUnique({
        where: isUuid
          ? { id: trimmedIdentifier }
          : { tailNumber: trimmedIdentifier.toUpperCase() },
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


// ============================================================================
// DAY 17 (Dev 2): GET ALL MAINTENANCE CHECKS FOR AN AIRCRAFT
// Route: GET /api/fleet/maintenance/aircraft/:id
// Features:
//   - Smart Lookup: Accepts both Tail Number (e.g. "VT-IND-101") OR UUID
//   - Filter Support: Optional query params (?status=OVERDUE, ?checkType=A_CHECK)
//   - Summary Counters: Total, Scheduled, Due, Overdue & Completed stats
// Access: All Authenticated Users (Admin, Manager, Technician, QA)
// ============================================================================
router.get(
  '/aircraft/:id',
  requireAuth,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status, checkType } = req.query;

      // 1. Validation: Identifier empty toh nahi hai
      if (!id || !id.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Aircraft ID or Tail Number parameter is required in URL.'
        });
      }

      const normalized = id.trim();

      // 2. Smart Lookup: Check karein agar input UUID hai ya Tail Number (e.g. VT-IND-101)
      const aircraft = await prisma.aircraft.findFirst({
        where: {
          OR: [
            { id: normalized },
            { tailNumber: normalized.toUpperCase() }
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

      // 3. Agar aircraft nahi mila
      if (!aircraft) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: `Aircraft '${normalized}' does not exist in fleet database.`
        });
      }

      // 4. Optional Filters build karein (status & checkType)
      const whereClause = {
        aircraftId: aircraft.id
      };

      if (status && typeof status === 'string') {
        const upperStatus = status.trim().toUpperCase();
        const allowedStatuses = ['SCHEDULED', 'DUE', 'OVERDUE', 'IN_PROGRESS', 'COMPLETED'];
        if (allowedStatuses.includes(upperStatus)) {
          whereClause.status = upperStatus;
        }
      }

      if (checkType && typeof checkType === 'string') {
        const upperType = checkType.trim().toUpperCase();
        if (ALLOWED_CHECK_TYPES.includes(upperType)) {
          whereClause.checkType = upperType;
        }
      }

      // 5. Database se maintenance checks fetch karein
      const checks = await prisma.maintenanceCheck.findMany({
        where: whereClause,
        orderBy: [
          { status: 'asc' },      // Priority sorting
          { dueAtHours: 'asc' },   // Pehle aane wale hours pehle
          { createdAt: 'desc' }
        ]
      });

      // 6. Summary metrics calculate karein (Dashboard KPIs ke liye)
      const allChecksForAircraft = await prisma.maintenanceCheck.findMany({
        where: { aircraftId: aircraft.id },
        select: { status: true }
      });

      const summary = {
        totalChecks: allChecksForAircraft.length,
        scheduled: allChecksForAircraft.filter(c => c.status === 'SCHEDULED').length,
        due: allChecksForAircraft.filter(c => c.status === 'DUE').length,
        overdue: allChecksForAircraft.filter(c => c.status === 'OVERDUE').length,
        inProgress: allChecksForAircraft.filter(c => c.status === 'IN_PROGRESS').length,
        completed: allChecksForAircraft.filter(c => c.status === 'COMPLETED').length
      };

      // 7. Success Response bhejhein
      return res.status(200).json({
        status: 'SUCCESS',
        message: `Maintenance checks retrieved successfully for ${aircraft.tailNumber}`,
        data: {
          aircraft,
          summary,
          checks
        }
      });

    } catch (error) {
      console.error('[Fleet Service] Fetch aircraft maintenance checks error:', error);
      return res.status(500).json({
        status: 'SERVER_ERROR',
        message: 'Failed to retrieve aircraft maintenance checks.'
      });
    }
  }
);


// ============================================================================
// DAY 18 (Dev 2): AUTOMATED MAINTENANCE CHECK UPDATER API
// Route: POST /api/fleet/maintenance/aircraft/:id/sync-due-status
// Features:
//   - If remainingHours <= 0, automatically flips status to DUE or OVERDUE
//   - Supports Tail Number (VT-IND-101) or UUID
//   - Auto-recalculates aircraft health score
// Access: Restricted to ADMIN, MANAGER, TECHNICIAN
// ============================================================================
router.post(
  '/aircraft/:id/sync-due-status',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN']),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!id || !id.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          message: 'Aircraft ID or Tail Number parameter is required.'
        });
      }

      const result = await updateAircraftMaintenanceDueStatus(id.trim());

      return res.status(200).json({
        status: 'SUCCESS',
        message: `Maintenance due statuses evaluated and updated for ${result.tailNumber}.`,
        data: result
      });
    } catch (error) {
      if (error.message.includes('not found')) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: error.message
        });
      }

      console.error('[Fleet Service] Sync due status error:', error);
      return res.status(500).json({
        status: 'SERVER_ERROR',
        message: 'Failed to evaluate maintenance due status.'
      });
    }
  }
);

// ============================================================================
// DAY 18 (Dev 2): FLEET-WIDE BATCH DUE ENGINE SYNC
// Route: POST /api/fleet/maintenance/sync-all-due
// Access: Restricted to ADMIN, MANAGER
// ============================================================================
router.post(
  '/sync-all-due',
  requireAuth,
  requireRole(['ADMIN', 'MANAGER']),
  async (req, res) => {
    try {
      const batchResult = await syncAllFleetDueStatuses();

      return res.status(200).json({
        status: 'SUCCESS',
        message: 'Fleet-wide maintenance due statuses evaluated successfully.',
        data: batchResult
      });
    } catch (error) {
      console.error('[Fleet Service] Fleet batch sync error:', error);
      return res.status(500).json({
        status: 'SERVER_ERROR',
        message: 'Failed to execute fleet-wide maintenance due sync.'
      });
    }
  }
);





module.exports = router;
