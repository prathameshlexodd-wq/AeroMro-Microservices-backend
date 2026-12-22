/**
 * ============================================================================
 * AeroMRO Fleet Service - Maintenance Due Engine (Day 18 Dev 2 Deliverable)
 * ============================================================================
 * Purpose:
 *   Automated engine to evaluate remaining flight hours & calendar dates:
 *   - If remainingHours <= 0 and >= -50 -> Update to 'DUE'
 *   - If remainingHours < -50 OR dueDate passed > 7 days -> Update to 'OVERDUE'
 *   - Auto-syncs aircraft Health Score whenever status flips to 'OVERDUE'
 * ============================================================================
 */

const prisma = require('../prisma');
const { recalculateAircraftHealth } = require('./aircraftHealth.service');

// Grace period: 50 Flight Hours or 7 Calendar Days before marked as critical OVERDUE
const OVERDUE_HOURS_THRESHOLD = -50; // 50 hours beyond due
const OVERDUE_DAYS_THRESHOLD = 7 * 24 * 60 * 60 * 1000; // 7 days in ms
const OVERDUE_CYCLES_THRESHOLD = -25; // 25 cycles beyond due

/**
 * Evaluate and update maintenance check statuses for a single aircraft
 * @param {string} identifier Aircraft UUID or Tail Number (e.g. VT-IND-101)
 * @param {object} db Prisma client or transaction instance
 */
async function updateAircraftMaintenanceDueStatus(identifier, db = prisma) {
  const normalized = identifier.trim();

  // 1. Fetch Aircraft with active maintenance checks
  const aircraft = await db.aircraft.findFirst({
    where: {
      OR: [
        { id: normalized },
        { tailNumber: normalized.toUpperCase() }
      ]
    },
    include: {
      maintenanceChecks: {
        where: {
          status: { notIn: ['COMPLETED', 'IN_PROGRESS'] } // Only inspect open checks
        }
      }
    }
  });

  if (!aircraft) {
    throw new Error(`Aircraft '${identifier}' not found in database.`);
  }

  const currentHours = Number(aircraft.totalFlightHours || 0);
    const currentCycles = Number(aircraft.totalCycles || 0);
  const now = new Date();
  const statusUpdates = [];

  // 2. Loop through open checks and evaluate
  for (const check of aircraft.maintenanceChecks) {
    const oldStatus = check.status;
    let newStatus = oldStatus;
    let reason = null;

    // A. Check by Flight Hours
    if (check.dueAtHours !== null && check.dueAtHours !== undefined) {
      const dueHours = Number(check.dueAtHours);
      const remainingHours = Number((dueHours - currentHours).toFixed(2));

      if (remainingHours < OVERDUE_HOURS_THRESHOLD) {
        newStatus = 'OVERDUE';
        reason = `Flight hours exceeded due threshold by ${Math.abs(remainingHours)} FH.`;
      } else if (remainingHours <= 0) {
        // Between 0 and -50 FH
        newStatus = oldStatus === 'OVERDUE' ? 'OVERDUE' : 'DUE';
        reason = `Flight hours threshold reached (${dueHours} FH target, current: ${currentHours} FH).`;
      }
    }

    // B. Check by Calendar Date (for LINE / 48hr checks)
    const targetDate = check.dueDate || check.dueAtDate;
    if (targetDate) {
      const timeDiff = now.getTime() - new Date(targetDate).getTime();
      if (timeDiff > OVERDUE_DAYS_THRESHOLD) {
        newStatus = 'OVERDUE';
        reason = `Calendar due date exceeded by more than 7 days.`;
      } else if (timeDiff >= 0) {
        // Due date reached
        if (newStatus !== 'OVERDUE') {
          newStatus = 'DUE';
          reason = `Calendar maintenance due date reached.`;
        }
      }
    }

        // C. Check by Flight Cycles
    if (check.dueAtCycles !== null && check.dueAtCycles !== undefined) {
      const dueCycles = Number(check.dueAtCycles);
      if (Number.isFinite(dueCycles)) {
        const remainingCycles = dueCycles - currentCycles;

        if (remainingCycles < OVERDUE_CYCLES_THRESHOLD) {
          newStatus = 'OVERDUE';
          reason = `Flight cycles exceeded due threshold by ${Math.abs(remainingCycles)} cycles.`;
        } else if (remainingCycles <= 0 && newStatus !== 'OVERDUE') {
          newStatus = oldStatus === 'OVERDUE' ? 'OVERDUE' : 'DUE';
          reason = `Flight cycles threshold reached (${dueCycles} cycles target, current: ${currentCycles}).`;
        }
      }
    }

    // 3. If status changed, update in PostgreSQL
    if (newStatus !== oldStatus) {
      await db.maintenanceCheck.update({
        where: { id: check.id },
        data: { status: newStatus }
      });

      statusUpdates.push({
        checkId: check.id,
        checkType: check.checkType,
        previousStatus: oldStatus,
        newStatus: newStatus,
        reason: reason
      });
    }
  }

  // 4. Auto-recalculate Health Score if any check transitioned to OVERDUE
  const hasOverdueTransitions = statusUpdates.some(u => u.newStatus === 'OVERDUE');
  let currentHealth = aircraft.healthScore;

  if (hasOverdueTransitions || statusUpdates.length > 0) {
    const healthResult = await recalculateAircraftHealth(aircraft.id, db);
    currentHealth = healthResult.healthScore;
  }

  return {
    aircraftId: aircraft.id,
    tailNumber: aircraft.tailNumber,
    currentFlightHours: currentHours,
    updatedChecksCount: statusUpdates.length,
    healthScore: currentHealth,
    transitions: statusUpdates
  };
}

/**
 * Fleet-Wide Batch Updater: Syncs all active aircraft across the airline
 */
async function syncAllFleetDueStatuses(db = prisma) {
  const activePlanes = await db.aircraft.findMany({
    where: { status: { not: 'RETIRED' } },
    select: { id: true, tailNumber: true }
  });

   const results = [];
  for (const plane of activePlanes) {
    const res = await updateAircraftMaintenanceDueStatus(plane.id, db);
    if (res.updatedChecksCount > 0) {
      try {
        await triggerAutoWorkOrdersForDueChecks(plane.id, db);
      } catch (err) {
        console.warn(`[DueSync] Auto-WO trigger warning for ${plane.tailNumber}:`, err.message);
      }
    }
    results.push(res);
  }

  const totalUpdated = results.reduce((sum, r) => sum + r.updatedChecksCount, 0);

  return {
    totalAircraftScanned: activePlanes.length,
    totalChecksUpdated: totalUpdated,
    fleetResults: results
  };
}



const { autoGenerateWorkOrder, getStatusCode, isRetryableError } = require('../clients/wo.client');
// Agar server crash/restart ho jaye toh 2 minute baad stale 'TRIGGERING' lock auto-expire ho jayega
const WO_SYNC_STALE_LOCK_MS = 2 * 60 * 1000;

/**
 * Helper: Local DB update with 1 quick retry for transient DB glitches
 */
async function markCheckAsLinked(db, checkId, workOrderId, workOrderNumber) {
  const payload = {
    where: { id: checkId },
    data: {
      workOrderId,
      workOrderNumber: workOrderNumber || null,
      woSyncStatus: 'LINKED',
      woSyncStartedAt: null
    }
  };

  try {
    return await db.maintenanceCheck.update(payload);
  } catch (err) {
    console.warn(`⚠️ [Day 42] Retrying fleet_db update for check ${checkId}:`, err.message);
    return await db.maintenanceCheck.update(payload);
  }
}

/**
 * DAY 42 (Option A + Zombie Lock Fix):
 * Atomically claims DUE/OVERDUE checks, calls wo-service, and saves workOrderId.
 */
async function triggerAutoWorkOrdersForDueChecks(aircraftId, db = prisma) {
  const staleCutoff = new Date(Date.now() - WO_SYNC_STALE_LOCK_MS);

  const candidateChecks = await db.maintenanceCheck.findMany({
    where: {
      aircraftId,
      status: { in: ['DUE', 'OVERDUE'] },
      workOrderId: null,
      OR: [
        { woSyncStatus: 'IDLE' },
        {
          woSyncStatus: 'TRIGGERING',
          woSyncStartedAt: { lt: staleCutoff }
        }
      ]
    },
    include: {
      aircraft: {
        select: { id: true, tailNumber: true }
      }
    }
  });

  const triggeredWorkOrders = [];

  for (const check of candidateChecks) {
    // 1. Atomic Claim: Concurrent requests me se sirf 1 ko count === 1 milega
    const claim = await db.maintenanceCheck.updateMany({
      where: {
        id: check.id,
        workOrderId: null,
        OR: [
          { woSyncStatus: 'IDLE' },
          {
            woSyncStatus: 'TRIGGERING',
            woSyncStartedAt: { lt: staleCutoff }
          }
        ]
      },
      data: {
        woSyncStatus: 'TRIGGERING',
        woSyncStartedAt: new Date()
      }
    });

    if (claim.count !== 1) {
      continue; // Kisi aur request ne already claim kar liya hai
    }

    // 2. HTTP Call to wo-service
    try {
      const priority = check.status === 'OVERDUE' ? 'CRITICAL' : 'HIGH';
      const woResponse = await autoGenerateWorkOrder({
        aircraftId: check.aircraft.id,
        aircraftTail: check.aircraft.tailNumber,
        checkType: check.checkType,
        priority,
        description: `Auto-triggered by Fleet Service because ${check.checkType} reached ${check.status} threshold.`
      });

      const workOrder = woResponse?.data;
      if (!workOrder?.id) {
        throw new Error('wo-service returned success without a valid workOrder.id');
      }

      // 3. Mark LINKED & Save workOrderId in fleet_db
      await markCheckAsLinked(db, check.id, workOrder.id, workOrder.woNumber);

      triggeredWorkOrders.push({
        checkId: check.id,
        checkType: check.checkType,
        checkStatus: check.status,
        workOrderId: workOrder.id,
        workOrderNumber: workOrder.woNumber,
        isExisting: Boolean(woResponse.isExisting)
      });
    } catch (err) {
      // 4. Error aane par lock release karein (IDLE wapas set karein) taaki retry ho sake
      try {
        await db.maintenanceCheck.updateMany({
          where: {
            id: check.id,
            workOrderId: null,
            woSyncStatus: 'TRIGGERING'
          },
          data: {
            woSyncStatus: 'IDLE',
            woSyncStartedAt: null
          }
        });
      } catch (unlockErr) {
        console.error(` Failed to release lock for check ${check.id}:`, unlockErr.message);
      }

      console.error(
        ` Failed to auto-trigger WO for check ${check.id} (${check.checkType}):`,
        err.message
      );
      const statusCode = getStatusCode(err);
      triggeredWorkOrders.push({
        checkId: check.id,
        checkType: check.checkType,
        syncStatus: 'FAILED',
        retryable: isRetryableError(err),
        statusCode: statusCode ?? 503,
        error: err.message
      });
    }
  }

  return triggeredWorkOrders;
}

module.exports = {
  updateAircraftMaintenanceDueStatus,
  syncAllFleetDueStatuses,
  triggerAutoWorkOrdersForDueChecks
};