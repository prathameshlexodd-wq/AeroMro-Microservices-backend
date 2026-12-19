const commandCenterService = require('../services/commandCenter.service');

/**
 * GET /api/command-center
 */
async function getCommandCenter(req, res) {
  try {
    const snapshot = await commandCenterService.getCommandCenterSnapshot(req.user);

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Command center data retrieved successfully.',
      data: snapshot,
    });
  } catch (error) {
    if (error.statusCode === 503) {
      return res.status(503).json({
        status: 'SERVICE_UNAVAILABLE',
        error: error.message,
      });
    }

    console.error('[CommandCenterController.getCommandCenter] Error:', error.message);
    return res.status(error.statusCode || 500).json({
      status: 'INTERNAL_ERROR',
      error: 'Failed to retrieve command center data.',
    });
  }
}

module.exports = {
  getCommandCenter,
};