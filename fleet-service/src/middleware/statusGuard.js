// fleet-service/src/middleware/statusGuard.js
const prisma = require('../prisma');

const validateStatusTransition = async (req, res, next) => {
  try {
    const { id } = req.params; // Yeh id UUID bhi ho sakti hai ya Tail Number bhi!
    let { status, reason } = req.body;

    const allowedStatuses = ['ACTIVE', 'IN_MAINTENANCE', 'GROUNDED', 'RETIRED'];

    // 1. Status field presence check
    if (!status || typeof status !== 'string') {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        error: `A valid 'status' string is required. Allowed values: [${allowedStatuses.join(', ')}]`
      });
    } 

    const nextStatus = status.trim().toUpperCase();

    // 2. Enum validity check
    if (!allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        error: `Invalid status '${status}'. Must be one of: [${allowedStatuses.join(', ')}]`
      });
    }

    // 3. SMART LOOKUP: Check if 'id' is a Tail Number or UUID
      if (typeof id !== 'string' || !id.trim()) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        error: 'A valid aircraft ID or tail number is required.'
      });
    }

    const normalizedIdentifier = id.trim();

    const aircraft = await prisma.aircraft.findFirst({
      where: {
        OR: [
          { id: normalizedIdentifier },
          { tailNumber: normalizedIdentifier.toUpperCase() }
        ]
      },
      include: {
        maintenanceChecks: {
          where: {
            status: { in: ['OVERDUE', 'IN_PROGRESS'] }
          }
        }
      }
    });

    if (!aircraft) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        error: `Aircraft '${id}' does not exist in fleet database.`
      });
    }

    // 4. Redundant Transition Check
    if (aircraft.status === nextStatus) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: `Aircraft ${aircraft.tailNumber} is already in '${nextStatus}' status. No transition needed.`
      });
    }

    // 5. Critical Rule: Cannot activate aircraft if maintenance checks are OVERDUE or IN_PROGRESS
    if (nextStatus === 'ACTIVE') {
      const activePendingChecks = aircraft.maintenanceChecks;

      if (activePendingChecks.length > 0) {
        const checkTypes = activePendingChecks.map(c => `${c.checkType} (${c.status})`).join(', ');
        return res.status(400).json({
          status: 'SAFETY_VIOLATION_BLOCKED 🛑',
          error: `Cannot transition aircraft to ACTIVE. It has unresolved critical maintenance: [${checkTypes}]. Complete maintenance before returning to service.`
        });
      }
    }

    // 6. Audit Requirement: Grounding or Retiring requires a mandatory reason
    if (nextStatus === 'GROUNDED' || nextStatus === 'RETIRED') {
      if (!reason || typeof reason !== 'string' || !reason.trim()) {
        return res.status(400).json({
          status: 'VALIDATION_ERROR',
          error: `A mandatory 'reason' is required when transitioning an aircraft to '${nextStatus}'.`
        });
      }
    }

    // Attach verified entities to req
    req.targetAircraft = aircraft;
    req.nextStatus = nextStatus;
    req.transitionReason =
    typeof reason === 'string' && reason.trim()
    ? reason.trim()
    : null;

    next();
  } catch (error) {
    console.error('[Status Guard Error]:', error);
    return res.status(500).json({
      status: 'SERVER_ERROR',
      error: 'Failed to validate status transition due to an internal server error.'
    });
  }
};

module.exports = { validateStatusTransition };