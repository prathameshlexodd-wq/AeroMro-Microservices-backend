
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


// ============================================================================
// DAY 23 (Dev 2): FLEET ATTENTION LIST API (Top 5 Urgent Aircraft)
// Route: GET /api/fleet/dashboard/attention-list
// ============================================================================
router.get('/attention-list', requireAuth, async (req, res) => {
  try {
    // Top 5 aircraft jinki health score sabse kam hai aur maintenance checks due hain
    const aircraftList = await prisma.aircraft.findMany({
      where: {
        status: { not: 'RETIRED' }
      },
      orderBy: [
        { healthScore: 'asc' }, // Sabse kam health score pehle
        { updatedAt: 'desc' }
      ],
      take: 5,
      select: {
        id: true,
        tailNumber: true,
        model: true,
        manufacturer: true,
        status: true,
        healthScore: true,
        totalFlightHours: true,
        totalCycles: true,
        baseAirport: true,
        maintenanceChecks: {
          where: {
            status: { in: ['OVERDUE', 'DUE'] }
          },
          select: {
            id: true,
            checkType: true,
            status: true,
            dueDate: true,
            dueAtHours: true
          }
        }
      }
    });
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Fleet maintenance attention list retrieved successfully.',
      count: aircraftList.length,
      data: aircraftList
    });
  } catch (error) {
    console.error('Fleet attention list failed:', error);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Unable to retrieve fleet attention list.'
    });
  }
});

module.exports = router;
