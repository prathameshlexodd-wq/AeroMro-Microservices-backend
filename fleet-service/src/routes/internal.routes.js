const express = require('express');
const prisma = require('../prisma');
const { requireInternalService } = require('../middleware/internalAuth');
const { recalculateAircraftHealth } = require('../services/aircraftHealth.service');

const router = express.Router();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * DAY 43 (Final Hardened): PATCH /api/internal/aircraft/:id/maintenance-lock
 * Unconditionally enforces Work Order ownership across ALL statuses.
 */
router.patch(
  '/aircraft/:id/maintenance-lock',
  requireInternalService,
  async (req, res) => {
    try {
      const rawId = req.params.id;
      if (typeof rawId !== 'string' || !rawId.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'Aircraft ID or tail number is required.'
        });
      }

      const { workOrderId, woNumber } = req.body || {};
      if (typeof workOrderId !== 'string' || !UUID_REGEX.test(workOrderId.trim())) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'Valid workOrderId (UUID) is required to lock aircraft for maintenance.'
        });
      }

      const trimmedWoId = workOrderId.trim();
      const trimmedWoNumber = typeof woNumber === 'string' && woNumber.trim() ? woNumber.trim().toUpperCase() : null;
      const identifier = rawId.trim();
      const isUuid = UUID_REGEX.test(identifier);

      const outcome = await prisma.$transaction(async (tx) => {
        // 1. Pessimistic row lock on aircraft
        const lockedRows = isUuid
          ? await tx.$queryRaw`SELECT id FROM aircraft WHERE id = ${identifier} FOR UPDATE`
          : await tx.$queryRaw`SELECT id FROM aircraft WHERE tail_number = ${identifier.toUpperCase()} FOR UPDATE`;

        if (!lockedRows || lockedRows.length === 0) {
          const err = new Error(`Aircraft '${identifier}' not found.`);
          err.statusCode = 404;
          throw err;
        }

        const aircraft = await tx.aircraft.findUnique({
          where: { id: lockedRows[0].id },
          select: {
            id: true,
            tailNumber: true,
            status: true,
            healthScore: true,
            activeMaintenanceWorkOrderId: true,
            activeMaintenanceWoNumber: true
          }
        });

        // 2. Guard: RETIRED aircraft cannot enter maintenance
        if (aircraft.status === 'RETIRED') {
          const err = new Error(`CONFLICT: Aircraft '${aircraft.tailNumber}' is RETIRED and cannot enter maintenance.`);
          err.statusCode = 409;
          throw err;
        }

        // 3. Unconditional Ownership Guard (Protects across ALL statuses)
        if (aircraft.activeMaintenanceWorkOrderId && aircraft.activeMaintenanceWorkOrderId !== trimmedWoId) {
          const err = new Error(
            `CONFLICT: Aircraft '${aircraft.tailNumber}' is already locked in maintenance by work order '${aircraft.activeMaintenanceWoNumber || aircraft.activeMaintenanceWorkOrderId}'.`
          );
          err.statusCode = 409;
          throw err;
        }

        if (aircraft.status === 'IN_MAINTENANCE' && aircraft.activeMaintenanceWorkOrderId === trimmedWoId) {
          return {
            alreadyLocked: true,
            previousStatus: 'IN_MAINTENANCE',
            aircraft
          };
        }

        // 4. Conditional Atomic Update & Claim Ownership (Requires null or same WO)
        const updateResult = await tx.aircraft.updateMany({
          where: {
            id: aircraft.id,
            status: { in: ['ACTIVE', 'GROUNDED', 'IN_MAINTENANCE'] },
            OR: [
              { activeMaintenanceWorkOrderId: null },
              { activeMaintenanceWorkOrderId: trimmedWoId }
            ]
          },
          data: {
            status: 'IN_MAINTENANCE',
            activeMaintenanceWorkOrderId: trimmedWoId,
            activeMaintenanceWoNumber: trimmedWoNumber
          }
        });

        if (updateResult.count !== 1) {
          const err = new Error('CONFLICT: Aircraft lock state changed concurrently. Please retry.');
          err.statusCode = 409;
          throw err;
        }

        // 5. Sync Health Score
        const updatedHealth = await recalculateAircraftHealth(aircraft.id, tx);

        return {
          alreadyLocked: false,
          previousStatus: aircraft.status,
          aircraft: {
            ...updatedHealth,
            activeMaintenanceWorkOrderId: trimmedWoId,
            activeMaintenanceWoNumber: trimmedWoNumber
          }
        };
      });

      return res.status(200).json({
        status: 'SUCCESS',
        alreadyLocked: outcome.alreadyLocked,
        previousStatus: outcome.previousStatus,
        message: outcome.alreadyLocked
          ? `Aircraft '${outcome.aircraft.tailNumber}' is already locked by this work order.`
          : `Aircraft '${outcome.aircraft.tailNumber}' locked to IN_MAINTENANCE for work order '${trimmedWoNumber || trimmedWoId}'.`,
        data: outcome.aircraft
      });
    } catch (error) {
      if (error.statusCode === 404) {
        return res.status(404).json({ status: 'NOT_FOUND', error: error.message });
      }
      if (error.statusCode === 409) {
        return res.status(409).json({
          status: 'CONFLICT',
          error: error.message.replace(/^CONFLICT:\s*/, '')
        });
      }

      console.error(' [Fleet Internal Maintenance-Lock] Error:', error.message);
      return res.status(500).json({
        status: 'INTERNAL_SERVER_ERROR',
        error: 'Failed to lock aircraft for maintenance.'
      });
    }
  }
);

/**
 * DAY 44 (Production-Ready): PATCH /api/internal/aircraft/:id/return-to-service
 * 1. Always marks the completed Work Order's linked MaintenanceCheck(s) as COMPLETED.
 * 2. Always releases activeMaintenanceWorkOrderId if held by this Work Order (prevents deadlock).
 * 3. Transitions aircraft to ACTIVE ONLY if no other active WOs and no OVERDUE checks remain.
 */
router.patch(
  '/aircraft/:id/return-to-service',
  requireInternalService,
  async (req, res) => {
    try {
      const rawId = req.params.id;
      if (typeof rawId !== 'string' || !rawId.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'Aircraft ID or tail number is required.'
        });
      }

      const { workOrderId, woNumber, otherActiveWorkOrdersCount = 0 } = req.body || {};
      if (typeof workOrderId !== 'string' || !UUID_REGEX.test(workOrderId.trim())) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'Valid workOrderId (UUID) is required to release maintenance lock.'
        });
      }

      if (!Number.isInteger(otherActiveWorkOrdersCount) || otherActiveWorkOrdersCount < 0) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: 'otherActiveWorkOrdersCount must be a non-negative integer.'
        });
      }

      const trimmedId = rawId.trim();
      const isUuid = UUID_REGEX.test(trimmedId);
      const trimmedWoId = workOrderId.trim();
      const trimmedWoNumber = typeof woNumber === 'string' && woNumber.trim()
        ? woNumber.trim().toUpperCase()
        : null;

      const result = await prisma.$transaction(async (tx) => {
        // 1. Pessimistic Row Lock (FOR UPDATE)
        const lockedRows = isUuid
          ? await tx.$queryRaw`SELECT id FROM aircraft WHERE id = ${trimmedId} FOR UPDATE`
          : await tx.$queryRaw`SELECT id FROM aircraft WHERE tail_number = ${trimmedId.toUpperCase()} FOR UPDATE`;

        if (!lockedRows || lockedRows.length === 0) {
          const err = new Error(`NOT_FOUND: Aircraft '${trimmedId}' not found.`);
          err.statusCode = 404;
          throw err;
        }

        const aircraft = await tx.aircraft.findUnique({
          where: { id: lockedRows[0].id }
        });

        if (aircraft.status === 'RETIRED') {
          const err = new Error(`CONFLICT: Aircraft '${aircraft.tailNumber}' is RETIRED and cannot return to service.`);
          err.statusCode = 409;
          throw err;
        }

        const now = new Date();

             // 2. Fetch & ALWAYS mark MaintenanceCheck(s) linked to this Work Order as COMPLETED
        const checksToComplete = await tx.maintenanceCheck.findMany({
          where: {
            aircraftId: aircraft.id,
            workOrderId: trimmedWoId,
            status: { not: 'COMPLETED' }
          }
        });

        const completedChecksResult = await tx.maintenanceCheck.updateMany({
          where: {
            aircraftId: aircraft.id,
            workOrderId: trimmedWoId,
            status: { not: 'COMPLETED' }
          },
          data: {
            status: 'COMPLETED',
            completedAt: now
          }
        });

        // 2B. Auto-schedule next recurring check (Hours + Cycles + Calendar Date)
        const RECURRING_CYCLE_INTERVALS = {
          A_CHECK: 250,
          B_CHECK: 750,
          C_CHECK: 2000,
          D_CHECK: 12500,
          ENGINE_INSPECTION: 1500,
          COMPONENT_REPLACEMENT: 5000
        };
        const RECURRING_DAYS_INTERVALS = {
          LINE: 1,
          LINE_CHECK: 2
        };

        const rawCurrentHours = Number(aircraft.totalFlightHours);
        const hasValidHours =
          aircraft.totalFlightHours != null && Number.isFinite(rawCurrentHours);
        const rawCurrentCycles = Number(aircraft.totalCycles);
        const hasValidCycles =
          aircraft.totalCycles != null && Number.isInteger(rawCurrentCycles);

        if (!hasValidHours) {
          console.warn(
            `[Fleet Return-To-Service] Invalid totalFlightHours for ${aircraft.tailNumber}; skipping auto-reschedule.`
          );
        } else {
          for (const check of checksToComplete) {
            const intervalHrs =
              check.intervalHours != null ? Number(check.intervalHours) : null;
            const hasInterval =
              intervalHrs !== null && Number.isFinite(intervalHrs) && intervalHrs > 0;
            const cycleInterval = RECURRING_CYCLE_INTERVALS[check.checkType] || null;
            const daysInterval = RECURRING_DAYS_INTERVALS[check.checkType] || null;

            if (!hasInterval && !daysInterval) continue;

            const existingOpen = await tx.maintenanceCheck.findFirst({
              where: {
                aircraftId: aircraft.id,
                checkType: check.checkType,
                status: { in: ['SCHEDULED', 'DUE', 'OVERDUE', 'IN_PROGRESS'] }
              },
              select: { id: true }
            });

            if (existingOpen) continue;

            const nextDueHours = hasInterval
              ? Number((rawCurrentHours + intervalHrs).toFixed(2))
              : null;
            const nextDueCycles =
              cycleInterval && hasValidCycles ? rawCurrentCycles + cycleInterval : null;
            const nextDueDate = daysInterval
              ? new Date(now.getTime() + daysInterval * 24 * 60 * 60 * 1000)
              : null;

            await tx.maintenanceCheck.create({
              data: {
                aircraftId: aircraft.id,
                checkType: check.checkType,
                ...(hasInterval ? { intervalHours: intervalHrs } : {}),
                ...(nextDueHours !== null ? { dueAtHours: nextDueHours } : {}),
                ...(nextDueCycles !== null ? { dueAtCycles: nextDueCycles } : {}),
                ...(nextDueDate ? { dueDate: nextDueDate, dueAtDate: nextDueDate } : {}),
                status: 'SCHEDULED',
                estimatedDowntimeHours: check.estimatedDowntimeHours,
                notes: `Auto-scheduled next ${check.checkType}${
                  nextDueHours !== null ? ` (${nextDueHours} FH)` : ''
                }`
              }
            });
          }
        }

        // 3. Check lock ownership without blocking check completion
        const lockHeldByThisWo = aircraft.activeMaintenanceWorkOrderId === trimmedWoId;
        const lockHeldByOtherWo = Boolean(
          aircraft.activeMaintenanceWorkOrderId &&
          aircraft.activeMaintenanceWorkOrderId !== trimmedWoId
        );

        // 4. Count remaining OVERDUE checks on this aircraft
        const remainingOverdueCount = await tx.maintenanceCheck.count({
          where: {
            aircraftId: aircraft.id,
            status: 'OVERDUE'
          }
        });

        // 5. Decide whether aircraft can safely return to ACTIVE
        let reason = 'RETURNED_TO_SERVICE';
        if (lockHeldByOtherWo) {
          reason = 'ANOTHER_WORK_ORDER_HOLDS_LOCK';
        } else if (otherActiveWorkOrdersCount > 0) {
          reason = 'OTHER_ACTIVE_WORK_ORDERS_REMAIN';
        } else if (remainingOverdueCount > 0) {
          reason = 'OVERDUE_CHECKS_REMAIN';
        }

        const canReturnToActive =
          !lockHeldByOtherWo &&
          otherActiveWorkOrdersCount === 0 &&
          remainingOverdueCount === 0;

        const updateData = {};
        if (lockHeldByThisWo) {
          updateData.activeMaintenanceWorkOrderId = null;
          updateData.activeMaintenanceWoNumber = null;
        }
        if (canReturnToActive) {
          updateData.status = 'ACTIVE';
          updateData.lastMaintenanceAt = now;
        }

        if (Object.keys(updateData).length > 0) {
          await tx.aircraft.update({
            where: { id: aircraft.id },
            data: updateData
          });
        }

        // 6. Recalculate Health Score inside the same transaction
        const healthResult = await recalculateAircraftHealth(aircraft.id, tx);

        return {
          aircraft: healthResult.aircraft || (await tx.aircraft.findUnique({ where: { id: aircraft.id } })),
          lockReleased: lockHeldByThisWo,
          returnedToService: canReturnToActive,
          completedChecksCount: completedChecksResult.count,
          remainingOverdueCount,
          otherActiveWorkOrdersCount,
          woNumber: trimmedWoNumber,
          reason
        };
      });

      const statusMsg = result.returnedToService
        ? `Aircraft '${result.aircraft.tailNumber}' returned to ACTIVE service.`
        : `Work order lock/check updated for '${result.aircraft.tailNumber}', aircraft kept in '${result.aircraft.status}' (${result.reason}).`;

      return res.status(200).json({
        status: 'SUCCESS',
        message: statusMsg,
        data: result.aircraft,
        meta: {
          lockReleased: result.lockReleased,
          returnedToService: result.returnedToService,
          completedChecksCount: result.completedChecksCount,
          remainingOverdueCount: result.remainingOverdueCount,
          otherActiveWorkOrdersCount: result.otherActiveWorkOrdersCount,
          reason: result.reason
        }
      });
    } catch (error) {
      if (error.statusCode === 404) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          error: error.message.replace(/^NOT_FOUND:\s*/, '')
        });
      }
      if (error.statusCode === 409) {
        return res.status(409).json({
          status: 'CONFLICT',
          error: error.message.replace(/^CONFLICT:\s*/, '')
        });
      }

      console.error('[Fleet Internal Return-To-Service] Error:', error.message);
      return res.status(500).json({
        status: 'INTERNAL_SERVER_ERROR',
        error: 'Failed to process aircraft return-to-service.'
      });
    }
  }
);

module.exports = router;