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
    results.push(res);
  }

  const totalUpdated = results.reduce((sum, r) => sum + r.updatedChecksCount, 0);

  return {
    totalAircraftScanned: activePlanes.length,
    totalChecksUpdated: totalUpdated,
    fleetResults: results
  };
}

module.exports = {
  updateAircraftMaintenanceDueStatus,
  syncAllFleetDueStatuses
};