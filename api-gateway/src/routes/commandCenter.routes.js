const express = require('express');
const commandCenterController = require('../controllers/commandCenter.controller');
const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/requireRole');

const router = express.Router();

// GET /api/command-center (All authenticated AeroMRO roles)
router.get(
  '/',
  verifyToken,
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER']),
  commandCenterController.getCommandCenter
);

module.exports = router;