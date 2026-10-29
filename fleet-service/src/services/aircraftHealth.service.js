
const prisma = require('../prisma');

const BASE_HEALTH_SCORE = 100;
const OVERDUE_CHECK_PENALTY = 20;
const GROUNDED_PENALTY = 30;

function calculateHealthScore(status, overdueCheckCount) {
  if (
    !Number.isInteger(overdueCheckCount) ||
    overdueCheckCount < 0
  ) {
    throw new Error(
      'overdueCheckCount must be a non-negative integer.'
    );
  }

  let score =
    BASE_HEALTH_SCORE -
    overdueCheckCount * OVERDUE_CHECK_PENALTY;

  if (status === 'GROUNDED') {
    score -= GROUNDED_PENALTY;
  }

  return Math.max(0, Math.min(100, score));
}


async function recalculateAircraftHealth(aircraftId, db = prisma) {
  const aircraft = await db.aircraft.findUnique({
    where: { id: aircraftId },
    select: {
      id: true,
      status: true,
      maintenanceChecks: {
        where: { status: 'OVERDUE' },
        select: { id: true }
      }
    }
  });

  if (!aircraft) {
    throw new Error('Aircraft not found.');
  }

  const overdueCheckCount = aircraft.maintenanceChecks.length;

  const healthScore = calculateHealthScore(
    aircraft.status,
    overdueCheckCount
  );

  const updatedAircraft = await db.aircraft.update({
    where: { id: aircraft.id },
    data: { healthScore },
    select: {
      id: true,
      tailNumber: true,
      status: true,
      healthScore: true
    }
  });

  return {
    ...updatedAircraft,
    overdueCheckCount
  };
}

/**
 * DAY 15 (Dev 2): Get comprehensive health score breakdown with airworthiness rating
 * @param {string} identifier Aircraft UUID or Tail Number
 * @param {object} db Prisma client or transaction instance
 */
async function getAircraftHealthBreakdown(identifier, db = prisma) {
  // 1. Fetch Aircraft along with overdue checks
  const aircraft = await db.aircraft.findFirst({
    where: {
      OR: [
        { id: identifier },
        { tailNumber: identifier.trim().toUpperCase() }
      ]
    },
    select: {
      id: true,
      tailNumber: true,
      status: true,
      healthScore: true,
      totalFlightHours: true,
      totalCycles: true,
      maintenanceChecks: {
        where: { status: 'OVERDUE' },
        select: {
          id: true,
          checkType: true,
          status: true,
          dueAtHours: true,
          dueAtDate: true
        }
      }
    }
  });

  if (!aircraft) {
    throw new Error(`Aircraft '${identifier}' not found.`);
  }

  // 2. Compute point deductions
  const overdueCount = aircraft.maintenanceChecks.length;
  const overdueDeduction = overdueCount * OVERDUE_CHECK_PENALTY;
  const statusDeduction = aircraft.status === 'GROUNDED' ? GROUNDED_PENALTY : 0;
  const totalDeductions = overdueDeduction + statusDeduction;

  const computedScore = Math.max(0, Math.min(100, BASE_HEALTH_SCORE - totalDeductions));

  // 3. Aviation Airworthiness Tier Rating
  let rating = 'AIRWORTHY'; // Green: 90-100
  if (computedScore < 70) {
    rating = 'CRITICAL';    // Red: <70
  } else if (computedScore < 90) {
    rating = 'CAUTION';     // Amber: 70-89
  }

  // 4. Return complete breakdown
  return {
    aircraftId: aircraft.id,
    tailNumber: aircraft.tailNumber,
    currentStatus: aircraft.status,
    healthScore: computedScore,
    airworthinessRating: rating,
    breakdown: {
      baseScore: BASE_HEALTH_SCORE,
      deductions: {
        statusPenalty: statusDeduction,
        overdueChecksPenalty: overdueDeduction,
        overdueCheckCount: overdueCount
      },
      totalDeductions: totalDeductions
    },
    overdueChecks: aircraft.maintenanceChecks
  };
}

module.exports = {
  calculateHealthScore,
  recalculateAircraftHealth,
  getAircraftHealthBreakdown
};
