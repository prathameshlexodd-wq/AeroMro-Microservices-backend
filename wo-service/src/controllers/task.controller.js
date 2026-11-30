const { toggleTask: toggleTaskService } = require('../services/task.service');

/**
 * DAY 34: PATCH /api/work-orders/tasks/:taskId/toggle
 * Task Checklist Toggle & Progress Recalculation Handler
 */
async function toggleTask(req, res) {
  try {
    const { taskId } = req.params;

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

    const result = await toggleTaskService(taskId, requestingUser);

    return res.status(200).json({
      status: 'SUCCESS',
      message: `Task #${result.toggledTask.sequence} is now ${result.toggledTask.isCompleted ? 'COMPLETED' : 'INCOMPLETE'}. Overall progress: ${result.progress.progressPercentage}%.`,
      data: result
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

    console.error('❌ [TaskController.toggleTask] Error:', error.message);
    return res.status(500).json({
      status: 'INTERNAL_SERVER_ERROR',
      error: 'Failed to toggle task',
      details: error.message
    });
  }
}

module.exports = {
  toggleTask
};