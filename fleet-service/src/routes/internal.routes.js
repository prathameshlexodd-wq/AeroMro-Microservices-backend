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

      console.error('❌ [Fleet Internal Maintenance-Lock] Error:', error.message);
      return res.status(500).json({
        status: 'INTERNAL_SERVER_ERROR',
        error: 'Failed to lock aircraft for maintenance.'
      });
    }
  }
);

module.exports = router;