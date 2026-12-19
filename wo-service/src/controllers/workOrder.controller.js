const workOrderService = require('../services/workOrder.service');

/**
 * GET /api/work-orders/templates/:checkType
 */
async function getTemplatePreview(req, res) {
  try {
    const { checkType } = req.params;
    const template = workOrderService.getTemplatePreview(checkType);
    return res.status(200).json({
      status: 'SUCCESS',
      data: template
    });
  } catch (error) {
    console.error('❌ [WorkOrderController.getTemplatePreview] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: error.message
    });
  }
}

/**
 * POST /api/work-orders/ (Manual Creation)
 */
async function createWorkOrder(req, res) {
  try {
    const workOrder = await workOrderService.createWorkOrder(req.body, req.user);
    return res.status(201).json({
      status: 'SUCCESS',
      message: 'Work order created successfully',
      data: workOrder
    });
  } catch (error) {
    if (error.message.startsWith('VALIDATION_ERROR:')) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: error.message.replace('VALIDATION_ERROR: ', '')
      });
    }

    console.error('❌ [WorkOrderController.createWorkOrder] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to create work order',
      details: error.message
    });
  }
}

/**
 * POST /api/work-orders/auto-generate (Semi-Automated)
 */
async function autoGenerateWorkOrder(req, res) {
  try {
    const result = await workOrderService.autoGenerateWorkOrder(req.body, req.user);
    const statusCode = result.isExisting ? 200 : 201;

    return res.status(statusCode).json({
      status: 'SUCCESS',
      isExisting: result.isExisting,
      message: result.message,
      data: result.workOrder
    });
  } catch (error) {
    if (error.message.startsWith('VALIDATION_ERROR:')) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: error.message.replace('VALIDATION_ERROR: ', '')
      });
    }

    console.error('❌ [WorkOrderController.autoGenerateWorkOrder] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to auto-generate work order',
      details: error.message
    });
  }
}

/**
 * GET /api/work-orders/ (Filter, Search, Pagination)
 */
async function getAllWorkOrders(req, res) {
  try {
    const result = await workOrderService.getAllWorkOrders(req.query);
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Work orders retrieved successfully',
      ...result
    });
  } catch (error) {
    console.error('❌ [WorkOrderController.getAllWorkOrders] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to fetch work orders',
      details: error.message
    });
  }
}

/**
 * GET /api/work-orders/:id (Dual Lookup Details)
 */
async function getWorkOrderById(req, res) {
  try {
    const { id } = req.params;
    const workOrder = await workOrderService.getWorkOrderById(id);

    if (!workOrder) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        error: `Work order '${id}' not found`
      });
    }

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Work order details retrieved successfully',
      data: workOrder
    });
  } catch (error) {
    console.error('❌ [WorkOrderController.getWorkOrderById] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to retrieve work order details',
      details: error.message
    });
  }
}

/**
 * DAY 31: GET /api/work-orders/mine (Technician Work Queue)
 */
async function getMyWorkQueue(req, res) {
  try {
    const technicianId = req.user?.id || req.headers['x-user-id'];

    if (!technicianId) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Authentication context missing. User ID required.'
      });
    }

    const queueData = await workOrderService.getMyWorkOrders(technicianId);

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Technician work queue retrieved successfully',
      technician: {
        id: technicianId,
        name: req.user?.name || req.headers['x-user-name'] || 'Authenticated Technician',
        role: req.user?.role || req.headers['x-user-role'] || 'TECHNICIAN'
      },
      ...queueData
    });
  } catch (error) {
    console.error(' [WorkOrderController.getMyWorkQueue] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to retrieve technician work queue',
      details: error.message
    });
  }
}

/**
 * DAY 33: PATCH /api/work-orders/:id/start (Start Work Lifecycle)
 */
async function startWorkOrder(req, res) {
  try {
    const { id } = req.params;

    const requestingUser = {
      id: req.user?.id || req.headers['x-user-id'],
      role: req.user?.role || req.headers['x-user-role'],
      name: req.user?.name || req.headers['x-user-name']
    };

    if (!requestingUser.id) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        error: 'Authentication context missing. User ID is required.'
      });
    }

    const updatedWorkOrder = await workOrderService.startWorkOrder(id, requestingUser);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Work order '${updatedWorkOrder.woNumber}' started successfully. Status is now IN_PROGRESS.`,
      data: updatedWorkOrder
    });
  } catch (error) {
    if (error.message.startsWith('VALIDATION_ERROR:')) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: error.message.replace('VALIDATION_ERROR: ', '')
      });
    }

    if (error.statusCode === 404) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        error: error.message
      });
    }

    if (error.statusCode === 403 || error.message.startsWith('FORBIDDEN:')) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        error: error.message.replace('FORBIDDEN: ', '')
      });
    }

    if (error.statusCode === 409 || error.message.startsWith('CONFLICT:')) {
      return res.status(409).json({
        status: 'CONFLICT',
        error: error.message.replace('CONFLICT: ', '')
      });
    }
        if (error.statusCode === 503 || error.statusCode === 504) {
      return res.status(error.statusCode).json({
        status: 'SERVICE_UNAVAILABLE',
        error: error.message.replace(/^SERVICE_UNAVAILABLE:\s*/, '')
      });
    }

    console.error('❌ [WorkOrderController.startWorkOrder] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to start work order',
      details: error.message
    });
  }
}
/**
 * GET /api/work-orders/ (Day 39: Filter, Search, Date-Range, Priority Sort + Status Summaries)
 */
async function getAllWorkOrders(req, res) {
  try {
    const result = await workOrderService.getAllWorkOrders(req.query);
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Work orders retrieved successfully',
      ...result
    });
  } catch (error) {
    const message = typeof error?.message === 'string' ? error.message : 'Failed to fetch work orders';
    if (error?.statusCode === 400 || message.startsWith('VALIDATION_ERROR:')) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: message.replace(/^VALIDATION_ERROR:\s*/, '')
      });
    }

    console.error('❌ [WorkOrderController.getAllWorkOrders] Error:', message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to fetch work orders',
      details: message
    });
  }
}

async function getWorkOrderSummary(req, res) {
  try {
    const summary = await workOrderService.getWorkOrderSummary();
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Work order summary retrieved successfully',
      data: summary
    });
  } catch (error) {
    console.error('[WorkOrderController.getWorkOrderSummary] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to retrieve work order summary'
    });
  }
}
module.exports = {
  getTemplatePreview,
  createWorkOrder,
  autoGenerateWorkOrder,
  getAllWorkOrders,
  getWorkOrderById,
  getMyWorkQueue,
  startWorkOrder,
  getWorkOrderSummary
};