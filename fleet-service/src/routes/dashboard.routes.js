
const express = require('express');
const prisma = require('../prisma');

const { requireAuth } = require('../middleware/authContext');

const router = express.Router();

// ============================================
// DAY 23: FLEET DASHBOARD METRICS API
// Route: GET /api/fleet/dashboard/metrics
// ============================================

router.get('/metrics', requireAuth, async (req, res) => {
  try {

    // Execute all three database queries simultaneously.
    const [
      totalAircraft,
      aircraftByStatus,
      healthAggregate
    ] = await Promise.all([

      // 1. Count all registered aircraft.
      prisma.aircraft.count(),

      // 2. Count aircraft grouped by their status.
      prisma.aircraft.groupBy({
        by: ['status'],
        _count: {
          _all: true
        }
      }),

      // 3. Calculate average health score.
      prisma.aircraft.aggregate({
        _avg: {
          healthScore: true
        }
      })

    ]);

    // Extract individual status counts.
    const activeAircraft =
      aircraftByStatus.find(item => item.status === 'ACTIVE')
        ?._count._all || 0;

    const groundedAircraft =
      aircraftByStatus.find(item => item.status === 'GROUNDED')
        ?._count._all || 0;

    const aircraftInMaintenance =
      aircraftByStatus.find(item => item.status === 'IN_MAINTENANCE')
        ?._count._all || 0;

    // Calculate average fleet health.
    const averageFleetHealth = Number(
      (healthAggregate._avg.healthScore ?? 0).toFixed(2)
    );

    // Return dashboard metrics.
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Fleet dashboard metrics retrieved successfully.',
      data: {
        totalAircraft,
        activeAircraft,
        groundedAircraft,
        aircraftInMaintenance,
        averageFleetHealth
      }
    });

  } catch (error) {

    console.error('Fleet dashboard metrics failed:', error);

    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve fleet dashboard metrics.'
    });

  }
});

module.exports = router;
