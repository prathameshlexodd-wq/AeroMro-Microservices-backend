const express = require('express');
const router = express.Router();

// Controllers
const workOrderController = require('../controllers/workOrder.controller');
const assignmentController = require('../controllers/assignment.controller');
const taskController = require('../controllers/task.controller');
const qaController = require('../controllers/qa.controller');

// Middlewares
const { requireAuth, requireRole } = require('../middleware/authContext');

// 1. Template Preview API
router.get(
  '/templates/:checkType',
  requireRole(['ADMIN', 'MANAGER']),
  workOrderController.getTemplatePreview
);

// 2. Create Work Order (Manual)
router.post(
  '/',
  requireRole(['ADMIN', 'MANAGER']),
  workOrderController.createWorkOrder
);

// 3. Semi-Automated / Template-Driven Generation
router.post(
  '/auto-generate',
  requireRole(['ADMIN', 'MANAGER', 'SYSTEM']),
  workOrderController.autoGenerateWorkOrder
);

// 4. Get All Work Orders (Search, Filter, Pagination)
router.get(
  '/',
  requireAuth,
  workOrderController.getAllWorkOrders
);

// DAY 30: Workload Inspection
router.get(
  '/technicians/workload',
  requireRole(['ADMIN', 'MANAGER']),
  assignmentController.getTechnicianWorkload
);

// DAY 30: Workload Board
router.get(
  '/technicians/workload-board',
  requireRole(['ADMIN', 'MANAGER']),
  assignmentController.getTechnicianWorkloadBoard
);

// DAY 31: Technician Personal Work Queue
router.get(
  '/mine',
  requireRole(['TECHNICIAN', 'ADMIN', 'MANAGER']),
  workOrderController.getMyWorkQueue
);

// DAY 36: QA Review Queue API (Strictly above /:id)
// Restricted to QA_OFFICER, MANAGER, and ADMIN
router.get(
  '/qa-queue',
  requireRole(['QA_OFFICER', 'MANAGER', 'ADMIN']),
  qaController.getQaReviewQueue
);

// DAY 34: Task Checklist Toggle API
router.patch(
  '/tasks/:taskId/toggle',
  requireRole(['TECHNICIAN', 'ADMIN', 'MANAGER']),
  taskController.toggleTask
);

router.get('/summary', requireAuth, workOrderController.getWorkOrderSummary);

// DAY 32: Get Single Work Order Details (Dual Lookup by ID or WO Number)
router.get(
  '/:id',
  requireRole(['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER']),
  workOrderController.getWorkOrderById
);

// DAY 29: Manual Technician Assignment
router.patch(
  '/:id/assign',
  requireRole(['ADMIN', 'MANAGER']),
  assignmentController.assignTechnician
);

// DAY 30: Automated Least-Loaded Routing
router.patch(
  '/:id/auto-assign',
  requireRole(['ADMIN', 'MANAGER']),
  assignmentController.autoAssignWorkOrder
);

// DAY 33: Start Work Lifecycle Transition
router.patch(
  '/:id/start',
  requireRole(['TECHNICIAN', 'ADMIN', 'MANAGER']),
  workOrderController.startWorkOrder
);

// DAY 35: Send to QA Validation Engine (100% Completion Enforced)
router.patch(
  '/:id/send-to-qa',
  requireRole(['TECHNICIAN', 'ADMIN', 'MANAGER']),
  qaController.sendToQa
);

// DAY 37: QA Action — Reject / Return to Technician
// Restricted to QA_OFFICER, MANAGER, and ADMIN
router.patch(
  '/:id/qa-reject',
  requireRole(['QA_OFFICER', 'MANAGER', 'ADMIN']),
  qaController.qaReject
);

// DAY 38: QA Action — Approve & Complete
// Restricted to QA_OFFICER, MANAGER, and ADMIN
router.patch(
  '/:id/qa-approve',
  requireRole(['QA_OFFICER', 'MANAGER', 'ADMIN']),
  qaController.qaApprove
);

module.exports = router;