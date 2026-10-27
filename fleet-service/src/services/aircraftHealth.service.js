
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

module.exports = {
  calculateHealthScore,
  recalculateAircraftHealth
};
