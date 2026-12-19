const {
  assignTechnician: assignTechnicianService,
  getTechnicianWorkloads: getTechnicianWorkloadsService,
  autoAssignLeastLoadedTechnician: autoAssignService,
  getTechnicianWorkloadBoard: getTechnicianWorkloadBoardService  
} = require('../services/assignment.service');

/**
 * DAY 29: PATCH /api/work-orders/:id/assign
 * Manual Technician Assignment
 */
async function assignTechnician(req, res) {
  try {
    const { id } = req.params;
    const { technicianId } = req.body;

    if (!technicianId) {
      return res.status(400).json({
        status: 'BAD_REQUEST',
        error: 'technicianId is required in request body'
      });
    }

    const updatedWorkOrder = await assignTechnicianService(id, technicianId);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Technician '${updatedWorkOrder.assignedToName}' assigned successfully`,
      data: updatedWorkOrder
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: error.statusCode === 400 ? 'BAD_REQUEST' : error.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
        error: error.message
      });
    }

    console.error('❌ [AssignmentController.assignTechnician] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to assign technician',
      details: error.message
    });
  }
}

/**
 * DAY 30: GET /api/work-orders/technicians/workload
 * Inspect Technician Workload Distribution
 */
async function getTechnicianWorkload(req, res) {
  try {
    const workloads = await getTechnicianWorkloadsService();

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Technician workload distribution retrieved successfully',
      count: workloads.length,
      data: workloads
    });
  } catch (error) {
    console.error('❌ [AssignmentController.getTechnicianWorkload] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to retrieve technician workloads',
      details: error.message
    });
  }
}

/**
 * DAY 30: PATCH /api/work-orders/:id/auto-assign
 * Automated Least-Loaded Technician Routing
 */
async function autoAssignWorkOrder(req, res) {
  try {
    const { id } = req.params;
    const assignedWorkOrder = await autoAssignService(id);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Work order '${assignedWorkOrder.woNumber}' automatically routed to least-loaded technician '${assignedWorkOrder.assignedToName}'.`,
      data: assignedWorkOrder
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        status: error.statusCode === 404 ? 'NOT_FOUND' : error.statusCode === 400 ? 'BAD_REQUEST' : 'SERVICE_UNAVAILABLE',
        error: error.message
      });
    }

    console.error('❌ [AssignmentController.autoAssignWorkOrder] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to auto-assign work order',
      details: error.message
    });
  }
}

/**
 * GET /api/work-orders/technicians/workload-board
 * Detailed Technician Workload Dashboard
 */
async function getTechnicianWorkloadBoard(req, res) {
  try {
    const board = await getTechnicianWorkloadBoardService();
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Technician workload board retrieved successfully',
      data: board
    });
  } catch (error) {
    console.error(' [AssignmentController.getTechnicianWorkloadBoard] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to retrieve technician workload board'
    });
  }
}

module.exports = {
  assignTechnician,
  getTechnicianWorkload,
  getTechnicianWorkloadBoard,
  autoAssignWorkOrder
};