const qaService = require('../services/qa.service');

/**
 * Security Helper: Extract ONLY Gateway-verified identity from req.user
 * Never fall back to raw req.headers['x-user-*'] (prevents spoofing).
 */
function getVerifiedUser(req) {
  if (!req.user || !req.user.isGatewayAuthenticated || !req.user.id) {
    return null;
  }
  return {
    id: req.user.id,
    role: req.user.role,
    name: req.user.name || req.user.email || req.user.role
  };
}

/**
 * Shared Error Handler for QA Controller
 */
function handleQaError(res, error, context, fallbackMessage) {
  const message = typeof error?.message === 'string' ? error.message : fallbackMessage;
  const statusCode = error?.statusCode;

  if (statusCode === 401 || message.startsWith('UNAUTHORIZED:')) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      error: message.replace(/^UNAUTHORIZED:\s*/, '')
    });
  }

  if (message.startsWith('INCOMPLETE_WORK_ORDER:') || message.startsWith('VALIDATION_ERROR:') || statusCode === 400) {
    const isValidationFailed = message.startsWith('INCOMPLETE_WORK_ORDER:');
    return res.status(400).json({
      status: isValidationFailed ? 'VALIDATION_FAILED' : 'BAD_REQUEST',
      error: message.replace(/^(INCOMPLETE_WORK_ORDER|VALIDATION_ERROR):\s*/, ''),
      ...(error?.details ? { details: error.details } : {})
    });
  }

  if (statusCode === 403 || message.startsWith('FORBIDDEN:')) {
    return res.status(403).json({
      status: 'FORBIDDEN',
      error: message.replace(/^FORBIDDEN:\s*/, '')
    });
  }

  if (statusCode === 404) {
    return res.status(404).json({
      status: 'NOT_FOUND',
      error: message
    });
  }

  if (statusCode === 409 || message.startsWith('CONFLICT:')) {
    return res.status(409).json({
      status: 'CONFLICT',
      error: message.replace(/^CONFLICT:\s*/, '')
    });
  }

  console.error(`❌ [QaController.${context}] Error:`, message);
  return res.status(500).json({
    status: 'INTERNAL_SERVER_ERROR',
    error: fallbackMessage,
    details: message
  });
}

/**
 * DAY 35: PATCH /api/work-orders/:id/send-to-qa
 */
async function sendToQa(req, res) {
  try {
    const requestingUser = getVerifiedUser(req);
    if (!requestingUser) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Verified Gateway authentication context missing.'
      });
    }

    const result = await qaService.sendToQa(req.params.id, requestingUser);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Work order '${result.workOrder.woNumber}' validated (100% completed) and successfully moved to QA_REVIEW queue.`,
      data: result.workOrder,
      progress: result.progress
    });
  } catch (error) {
    return handleQaError(res, error, 'sendToQa', 'Failed to submit work order to QA');
  }
}

/**
 * DAY 36: GET /api/work-orders/qa-queue
 */
async function getQaReviewQueue(req, res) {
  try {
    const requestingUser = getVerifiedUser(req);
    if (!requestingUser) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Verified Gateway authentication context missing.'
      });
    }

    const queueData = await qaService.getQaReviewQueue(req.query);

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'QA review queue retrieved successfully',
      inspector: {
        id: requestingUser.id,
        name: requestingUser.name,
        role: requestingUser.role
      },
      ...queueData
    });
  } catch (error) {
    return handleQaError(res, error, 'getQaReviewQueue', 'Failed to retrieve QA review queue');
  }
}

/**
 * DAY 37: PATCH /api/work-orders/:id/qa-reject
 */
async function qaReject(req, res) {
  try {
    const requestingUser = getVerifiedUser(req);
    if (!requestingUser) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Verified Gateway authentication context missing.'
      });
    }

    const result = await qaService.qaReject(req.params.id, req.body ?? {}, requestingUser);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Work order '${result.workOrder.woNumber}' rejected by QA and returned to technician (IN_PROGRESS).`,
      data: result.workOrder,
      auditLog: result.auditLog,
      reopenedTasksCount: result.reopenedTasksCount
    });
  } catch (error) {
    return handleQaError(res, error, 'qaReject', 'Failed to reject work order');
  }
}

/**
 * DAY 38: PATCH /api/work-orders/:id/qa-approve
 * QA Approval & Complete Handler
 */
async function qaApprove(req, res) {
  try {
    const requestingUser = getVerifiedUser(req);
    if (!requestingUser) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Verified Gateway authentication context missing.'
      });
    }

    const result = await qaService.qaApprove(req.params.id, req.body ?? {}, requestingUser);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Work order '${result.workOrder.woNumber}' approved by QA and marked COMPLETED.`,
      data: result.workOrder,
      auditLog: result.auditLog,
      fleetSync: result.fleetSync
    });
  } catch (error) {
    return handleQaError(res, error, 'qaApprove', 'Failed to approve work order');
  }
}

module.exports = {
  sendToQa,
  getQaReviewQueue,
  qaReject,
  qaApprove
};
