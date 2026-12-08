const { Prisma } = require('@prisma/client');
const prisma = require('../prisma');
const { returnAircraftToService, getStatusCode, isRetryableError } = require('../clients/fleet.client');
const VALID_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * DAY 35: Send to QA Validation Engine (Concurrency-Safe & Atomic)
 * - Strict User Context Check & Non-Empty String Identifier Validation
 * - Atomic Transaction with Task Validation
 * - Concurrency Lock: updateMany({ where: { id, status: 'IN_PROGRESS' } })
 * - Sets submittedForQaAt timestamp
 */
async function sendToQa(identifier, requestingUser) {
  // 1. Strict Requesting User Validation
  if (!requestingUser || typeof requestingUser !== 'object') {
    const error = new Error('UNAUTHORIZED: Authentication context is missing or invalid.');
    error.statusCode = 401;
    throw error;
  }

  const userId = requestingUser.id || requestingUser.userId;
  const userRole = (requestingUser.role || '').toUpperCase();

  if (!userId) {
    const error = new Error('UNAUTHORIZED: User ID is required to perform this action.');
    error.statusCode = 401;
    throw error;
  }

  // Edge-case Fix: Prevent whitespace-only strings
  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    const error = new Error('VALIDATION_ERROR: Work order ID or number is required.');
    error.statusCode = 400;
    throw error;
  }

  const trimmed = identifier.trim();

  // 2. Atomic Transaction Execution
  return await prisma.$transaction(async (tx) => {
    // A. Fetch Work Order along with all tasks
    const workOrder = await tx.workOrder.findFirst({
      where: {
        OR: [
          { id: trimmed },
          { woNumber: trimmed.toUpperCase() }
        ]
      },
      include: {
        tasks: {
          orderBy: { sequence: 'asc' }
        }
      }
    });

    if (!workOrder) {
      const error = new Error(`Work order '${trimmed}' not found.`);
      error.statusCode = 404;
      throw error;
    }

    // B. Authorization Guard: Assigned Tech OR Manager/Admin
    const isAssignedTech = workOrder.assignedToId && workOrder.assignedToId === userId;
    const isManagerOrAdmin = ['MANAGER', 'ADMIN'].includes(userRole);

    if (!isAssignedTech && !isManagerOrAdmin) {
      const error = new Error('FORBIDDEN: Only the assigned technician or a manager can submit this work order to QA.');
      error.statusCode = 403;
      throw error;
    }

    // C. Lifecycle State Guard
    if (workOrder.status === 'QA_REVIEW') {
      const error = new Error(`CONFLICT: Work order '${workOrder.woNumber}' is already in QA_REVIEW queue.`);
      error.statusCode = 409;
      throw error;
    }

    if (workOrder.status !== 'IN_PROGRESS') {
      const error = new Error(`CONFLICT: Cannot submit work order with status '${workOrder.status}' to QA. Work order must be IN_PROGRESS.`);
      error.statusCode = 409;
      throw error;
    }

    // D. 100% Task Completion Safety Guard
    const totalTasks = workOrder.tasks.length;
    if (totalTasks === 0) {
      const error = new Error(`VALIDATION_ERROR: Cannot submit to QA. Work order '${workOrder.woNumber}' has no checklist tasks assigned.`);
      error.statusCode = 400;
      throw error;
    }

    const pendingTasks = workOrder.tasks.filter((t) => !t.isCompleted);
    if (pendingTasks.length > 0) {
      const pendingDescriptions = pendingTasks.map((t) => `Step #${t.sequence}: ${t.taskDescription}`);
      const error = new Error(
        `INCOMPLETE_WORK_ORDER: Cannot send to QA. ${pendingTasks.length} of ${totalTasks} tasks are still incomplete. Required 100% completion before QA review.`
      );
      error.statusCode = 400;
      error.details = {
        totalTasks,
        completedTasks: totalTasks - pendingTasks.length,
        pendingCount: pendingTasks.length,
        pendingTasks: pendingDescriptions
      };
      throw error;
    }

    // E. Concurrency-Safe Conditional Atomic Update
    const now = new Date();
    const updateResult = await tx.workOrder.updateMany({
      where: {
        id: workOrder.id,
        status: 'IN_PROGRESS' // Race condition barrier
      },
      data: {
        status: 'QA_REVIEW',
        submittedForQaAt: now
      }
    });

    if (updateResult.count !== 1) {
      const error = new Error('CONFLICT: Work order status was concurrently modified by another request. Please refresh and try again.');
      error.statusCode = 409;
      throw error;
    }

    // F. Return freshly updated work order
    const updatedOrder = await tx.workOrder.findUnique({
      where: { id: workOrder.id },
      include: {
        tasks: {
          orderBy: { sequence: 'asc' }
        }
      }
    });

    return {
      workOrder: updatedOrder,
      progress: {
        totalTasks,
        completedTasks: totalTasks,
        progressPercentage: 100,
        isFullyCompleted: true
      }
    };
  });
}

/**
 * DAY 36: QA Review Queue API (100% Secure, Parameterized & Concurrency-Safe)
 * - Security Fix: Zero SQL Injection (Uses Prisma.sql & Prisma.join with Parameterized bindings)
 * - Security Fix: Escapes LIKE wildcards (%, _)
 * - Consistency Fix: Wrapped in Prisma.$transaction to ensure read consistency
 * - Enum Type-Cast Safe: Casts to "WoStatus" and "WoPriority"
 * - Edge-Case Fix: Handles empty string & array query params safely
 * - Strict Pagination & Double-Layer BigInt protection
 */
async function getQaReviewQueue(query = {}) {
  let { priority, aircraftTail, page = '1', limit = '10' } = query;

  // Handle potential Array query parameters (e.g. ?page=1&page=2)
  if (Array.isArray(page)) page = page[0];
  if (Array.isArray(limit)) limit = limit[0];
  if (Array.isArray(priority)) priority = priority[0];
  if (Array.isArray(aircraftTail)) aircraftTail = aircraftTail[0];

  // 1. Strict Pagination Input Validation
  const pageNum = Number(page);
  const pageSize = Number(limit);

  if (!Number.isInteger(pageNum) || pageNum < 1) {
    const error = new Error("VALIDATION_ERROR: 'page' must be a positive integer greater than or equal to 1.");
    error.statusCode = 400;
    throw error;
  }

  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    const error = new Error("VALIDATION_ERROR: 'limit' must be an integer between 1 and 100.");
    error.statusCode = 400;
    throw error;
  }

  const offset = (pageNum - 1) * pageSize;

  // 2. Priority Enum Input Validation (Safely ignore empty string)
  let validatedPriority = null;
  if (priority !== undefined && String(priority).trim() !== '') {
    if (typeof priority !== 'string') {
      const error = new Error("VALIDATION_ERROR: 'priority' parameter must be a string.");
      error.statusCode = 400;
      throw error;
    }
    validatedPriority = priority.trim().toUpperCase();
    if (!VALID_PRIORITIES.includes(validatedPriority)) {
      const error = new Error(`VALIDATION_ERROR: Invalid priority '${priority}'. Allowed values: [${VALID_PRIORITIES.join(', ')}]`);
      error.statusCode = 400;
      throw error;
    }
  }

  // 3. Aircraft Tail Input Validation (Safely ignore empty string & escape wildcards)
  let validatedTailPattern = null;
  if (aircraftTail !== undefined && String(aircraftTail).trim() !== '') {
    if (typeof aircraftTail !== 'string') {
      const error = new Error("VALIDATION_ERROR: 'aircraftTail' filter must be a string.");
      error.statusCode = 400;
      throw error;
    }
    // Escape LIKE wildcards to prevent pattern injection attacks
    const escaped = aircraftTail.trim().replace(/[%_\\]/g, '\\$&');
    validatedTailPattern = `%${escaped}%`;
  }

  // 4. Safe Parameterized WHERE Clause construction using Prisma.sql
  const conditions = [Prisma.sql`status = 'QA_REVIEW'::"WoStatus"`];

  if (validatedPriority) {
    conditions.push(Prisma.sql`priority = ${validatedPriority}::"WoPriority"`);
  }
  if (validatedTailPattern) {
    conditions.push(Prisma.sql`aircraft_tail ILIKE ${validatedTailPattern}`);
  }

  const whereSql = Prisma.join(conditions, ' AND ');

  // 5. Data Consistency Fix: Wrap all read queries inside a single Prisma Transaction
  const [totalCountRows, entireQueueBreakdown, queueRows] = await prisma.$transaction([
    // A. Total count for current filter (Parameterized & Safe)
    prisma.$queryRaw(Prisma.sql`
      SELECT COUNT(*)::int as total 
      FROM work_orders 
      WHERE ${whereSql};
    `),

    // B. Entire QA Queue Global Breakdown (Parameterized & Safe)
    prisma.$queryRaw(Prisma.sql`
      SELECT priority::text as priority, COUNT(*)::int as count 
      FROM work_orders 
      WHERE status = 'QA_REVIEW'::"WoStatus"
      GROUP BY priority;
    `),

    // C. Paginated records with CASE priority ordering & FIFO submission time
    prisma.$queryRaw(Prisma.sql`
      SELECT 
        id, wo_number, aircraft_id, aircraft_tail, category::text, title, description, 
        priority::text, status::text, assigned_to_id, assigned_to_name, 
        created_at, started_at, submitted_for_qa_at, completed_at
      FROM work_orders
      WHERE ${whereSql}
      ORDER BY 
        CASE priority::text
          WHEN 'CRITICAL' THEN 1
          WHEN 'HIGH' THEN 2
          WHEN 'MEDIUM' THEN 3
          WHEN 'LOW' THEN 4
          ELSE 5
        END ASC,
        COALESCE(submitted_for_qa_at, created_at) ASC
      LIMIT ${pageSize} OFFSET ${offset};
    `)
  ]);

  // Safely parse total filtered count (BigInt-safe)
  const totalFilteredRecords = Number(totalCountRows[0]?.total || 0);

  // 6. Fetch nested tasks for the returned page
  const orderIds = queueRows.map((r) => r.id);
  const tasks = orderIds.length > 0
    ? await prisma.workOrderTask.findMany({
        where: { workOrderId: { in: orderIds } },
        orderBy: { sequence: 'asc' }
      })
    : [];

  const tasksByOrder = {};
  for (const t of tasks) {
    if (!tasksByOrder[t.workOrderId]) tasksByOrder[t.workOrderId] = [];
    tasksByOrder[t.workOrderId].push(t);
  }

  // 7. Format Entire Queue Global Summary (BigInt-Safe)
  const globalSummary = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, TOTAL: 0 };
  for (const row of entireQueueBreakdown) {
    const numericCount = Number(row.count || 0);
    if (globalSummary[row.priority] !== undefined) {
      globalSummary[row.priority] = numericCount;
      globalSummary.TOTAL += numericCount;
    }
  }

  // 8. Format Output Data
  const formattedOrders = queueRows.map((wo) => {
    const orderTasks = tasksByOrder[wo.id] || [];
    const totalTasks = orderTasks.length;
    const completedTasks = orderTasks.filter((t) => t.isCompleted).length;
    const completionPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    const isEligibleForRelease = totalTasks > 0 && completedTasks === totalTasks;

    return {
      id: wo.id,
      woNumber: wo.wo_number,
      aircraftId: wo.aircraft_id,
      aircraftTail: wo.aircraft_tail,
      category: wo.category,
      title: wo.title,
      description: wo.description,
      priority: wo.priority,
      status: wo.status,
      assignedToId: wo.assigned_to_id,
      assignedToName: wo.assigned_to_name,
      createdAt: wo.created_at,
      startedAt: wo.started_at,
      submittedForQaAt: wo.submitted_for_qa_at || wo.created_at,
      taskSummary: {
        totalTasks,
        completedTasks,
        completionPercentage,
        isEligibleForRelease
      },
      tasks: orderTasks
    };
  });

  return {
    entireQueueSummary: globalSummary,
    pagination: {
      page: pageNum,
      limit: pageSize,
      totalFilteredRecords,
      totalPages: Math.ceil(totalFilteredRecords / pageSize)
    },
    data: formattedOrders
  };
}

/**
 * DAY 37: QA Action — Reject / Return to Technician (Defense-in-Depth Hardened)
 * - Strict User, Role, Payload, & UUID validation
 * - Smart Identifier lookup (UUID vs WO Number)
 * - Pessimistic Row Lock (FOR UPDATE on work_orders) + Conditional Update
 * - Enforces at least 1 completed task is actually reopened
 */
async function qaReject(identifier, payload = {}, requestingUser) {
  // 1. Strict Requesting User, UserId & Role Validation
  if (!requestingUser || typeof requestingUser !== 'object' || Array.isArray(requestingUser)) {
    const error = new Error('UNAUTHORIZED: Authentication context is missing or invalid.');
    error.statusCode = 401;
    throw error;
  }

  const rawUserId = requestingUser.id ?? requestingUser.userId;
  if (typeof rawUserId !== 'string' || !UUID_REGEX.test(rawUserId.trim())) {
    const error = new Error('UNAUTHORIZED: Valid user UUID is required to perform QA rejection.');
    error.statusCode = 401;
    throw error;
  }
  const validatedUserId = rawUserId.trim();

  if (typeof requestingUser.role !== 'string' || !requestingUser.role.trim()) {
    const error = new Error('FORBIDDEN: Invalid user role.');
    error.statusCode = 403;
    throw error;
  }
  const userRole = requestingUser.role.trim().toUpperCase();

  if (!['QA_OFFICER', 'MANAGER', 'ADMIN'].includes(userRole)) {
    const error = new Error('FORBIDDEN: Only QA_OFFICER, MANAGER, or ADMIN can reject a work order.');
    error.statusCode = 403;
    throw error;
  }

  // 2. Identifier & Payload Validation
  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    const error = new Error('VALIDATION_ERROR: Work order ID or number is required.');
    error.statusCode = 400;
    throw error;
  }
  const trimmedId = identifier.trim();
  const isIdentifierUuid = UUID_REGEX.test(trimmedId);

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const error = new Error('VALIDATION_ERROR: Request body must be a JSON object.');
    error.statusCode = 400;
    throw error;
  }

  // 3. Rejection Notes Validation
  const rawNotes = payload.rejectionNotes ?? payload.rejection_notes;
  if (typeof rawNotes !== 'string' || rawNotes.trim().length < 5) {
    const error = new Error('VALIDATION_ERROR: rejectionNotes is required and must be at least 5 characters long.');
    error.statusCode = 400;
    throw error;
  }
  const trimmedNotes = rawNotes.trim();
  if (trimmedNotes.length > 1000) {
    const error = new Error('VALIDATION_ERROR: rejectionNotes cannot exceed 1000 characters.');
    error.statusCode = 400;
    throw error;
  }

  // 4. Mandatory Task-Level Reopen & UUID Validation
  const taskIdsToReopen = payload.taskIdsToReopen;
  if (!Array.isArray(taskIdsToReopen) || taskIdsToReopen.length === 0) {
    const error = new Error('VALIDATION_ERROR: taskIdsToReopen is required and at least one task UUID must be selected for reopening.');
    error.statusCode = 400;
    throw error;
  }

  const cleanedIds = taskIdsToReopen.map((id) => (typeof id === 'string' ? id.trim() : ''));
  if (cleanedIds.some((id) => !UUID_REGEX.test(id))) {
    const error = new Error('VALIDATION_ERROR: Every task ID in taskIdsToReopen must be a valid UUID.');
    error.statusCode = 400;
    throw error;
  }
  const validatedTaskIds = [...new Set(cleanedIds)];

  // 5. Atomic Transaction with Pessimistic Row Lock (FOR UPDATE)
  return await prisma.$transaction(async (tx) => {
    // A. Acquire row-level lock on work_orders FIRST to serialize concurrent QA actions
    const lockedRows = isIdentifierUuid
      ? await tx.$queryRaw`SELECT id FROM work_orders WHERE id = ${trimmedId} FOR UPDATE`
      : await tx.$queryRaw`SELECT id FROM work_orders WHERE wo_number = ${trimmedId.toUpperCase()} FOR UPDATE`;

    if (!lockedRows || lockedRows.length === 0) {
      const error = new Error(`Work order '${trimmedId}' not found.`);
      error.statusCode = 404;
      throw error;
    }

    const workOrder = await tx.workOrder.findUnique({
      where: { id: lockedRows[0].id },
      include: {
        tasks: {
          orderBy: { sequence: 'asc' }
        }
      }
    });

    // B. Lifecycle State Guard: Must be in QA_REVIEW
    if (workOrder.status !== 'QA_REVIEW') {
      const error = new Error(
        `CONFLICT: Cannot reject work order '${workOrder.woNumber}' with status '${workOrder.status}'. Work order must be in QA_REVIEW.`
      );
      error.statusCode = 409;
      throw error;
    }

    // C. Verify all taskIdsToReopen belong to this workOrder & at least 1 is currently completed
    const existingTaskIds = new Set(workOrder.tasks.map((t) => t.id));
    const invalidIds = validatedTaskIds.filter((tid) => !existingTaskIds.has(tid));
    if (invalidIds.length > 0) {
      const error = new Error(
        `VALIDATION_ERROR: Task ID(s) [${invalidIds.join(', ')}] do not belong to work order '${workOrder.woNumber}'.`
      );
      error.statusCode = 400;
      throw error;
    }

    const tasksToReopen = workOrder.tasks.filter((t) => validatedTaskIds.includes(t.id));
    const reopenedTasksCount = tasksToReopen.filter((t) => t.isCompleted).length;

    if (reopenedTasksCount === 0) {
      const error = new Error(
        'VALIDATION_ERROR: At least one selected task must currently be completed before it can be reopened.'
      );
      error.statusCode = 400;
      throw error;
    }

    // D. Conditional Atomic Update on work_orders FIRST (Defense in Depth)
    const now = new Date();
    const actorName = (typeof requestingUser.name === 'string' && requestingUser.name.trim())
      ? requestingUser.name.trim()
      : userRole;

    const updateResult = await tx.workOrder.updateMany({
      where: {
        id: workOrder.id,
        status: 'QA_REVIEW'
      },
      data: {
        status: 'IN_PROGRESS',
        submittedForQaAt: null,
        rejectionNotes: trimmedNotes,
        rejectedAt: now,
        rejectedById: validatedUserId,
        rejectedByName: actorName
      }
    });

    if (updateResult.count !== 1) {
      const error = new Error('CONFLICT: Work order status was concurrently modified by another request. Please refresh and try again.');
      error.statusCode = 409;
      throw error;
    }

    // E. Reopen selected tasks AFTER status transition succeeds (preserving task.notes)
    await tx.workOrderTask.updateMany({
      where: {
        id: { in: validatedTaskIds },
        workOrderId: workOrder.id
      },
      data: {
        isCompleted: false,
        completedAt: null
      }
    });

    // F. Store Audit Log Entry
    const auditLog = await tx.workOrderAuditLog.create({
      data: {
        workOrderId: workOrder.id,
        action: 'QA_REJECTED',
        actorId: validatedUserId,
        actorName,
        actorRole: userRole,
        notes: trimmedNotes,
        affectedTaskIds: validatedTaskIds
      }
    });

    // G. Return updated Work Order with tasks & auditLogs
    const updatedOrder = await tx.workOrder.findUnique({
      where: { id: workOrder.id },
      include: {
        tasks: { orderBy: { sequence: 'asc' } },
        auditLogs: { orderBy: { createdAt: 'desc' } }
      }
    });

    return {
      workOrder: updatedOrder,
      auditLog,
      reopenedTasksCount
    };
  });
}


/**
 * DAY 38: QA Action — Approve & Complete (Defense-in-Depth Hardened)
 * Dev 1: Transition QA_REVIEW -> COMPLETED and set completedAt timestamp
 * Dev 2: Restrict approval to QA_OFFICER, MANAGER, or ADMIN
 */
async function qaApprove(identifier, payload = {}, requestingUser) {
  // 1. Strict Requesting User, UserId & Role Validation
  if (!requestingUser || typeof requestingUser !== 'object' || Array.isArray(requestingUser)) {
    const error = new Error('UNAUTHORIZED: Authentication context is missing or invalid.');
    error.statusCode = 401;
    throw error;
  }

  const rawUserId = requestingUser.id ?? requestingUser.userId;
  if (typeof rawUserId !== 'string' || !UUID_REGEX.test(rawUserId.trim())) {
    const error = new Error('UNAUTHORIZED: Valid user UUID is required to approve a work order.');
    error.statusCode = 401;
    throw error;
  }
  const validatedUserId = rawUserId.trim();

  if (typeof requestingUser.role !== 'string' || !requestingUser.role.trim()) {
    const error = new Error('FORBIDDEN: Invalid user role.');
    error.statusCode = 403;
    throw error;
  }
  const userRole = requestingUser.role.trim().toUpperCase();

  if (!['QA_OFFICER', 'MANAGER', 'ADMIN'].includes(userRole)) {
    const error = new Error('FORBIDDEN: Only QA_OFFICER, MANAGER, or ADMIN can approve and complete a work order.');
    error.statusCode = 403;
    throw error;
  }

  // 2. Identifier & Optional Payload Validation
  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    const error = new Error('VALIDATION_ERROR: Work order ID or number is required.');
    error.statusCode = 400;
    throw error;
  }
  const trimmedId = identifier.trim();
  const isIdentifierUuid = UUID_REGEX.test(trimmedId);

  if (payload !== undefined && (payload === null || typeof payload !== 'object' || Array.isArray(payload))) {
    const error = new Error('VALIDATION_ERROR: Request body must be a JSON object.');
    error.statusCode = 400;
    throw error;
  }

  const rawNotes = payload?.approvalNotes ?? payload?.approval_notes;
  let trimmedNotes = 'QA inspection passed. Work order approved and marked COMPLETED.';
  if (rawNotes !== undefined && rawNotes !== null) {
    if (typeof rawNotes !== 'string') {
      const error = new Error('VALIDATION_ERROR: approvalNotes must be a string.');
      error.statusCode = 400;
      throw error;
    }
    if (rawNotes.trim().length > 1000) {
      const error = new Error('VALIDATION_ERROR: approvalNotes cannot exceed 1000 characters.');
      error.statusCode = 400;
      throw error;
    }
    if (rawNotes.trim().length > 0) {
      trimmedNotes = rawNotes.trim();
    }
  }


// }  // 3. Atomic Transaction with Pessimistic Row Lock + Aircraft Advisory Lock
  const txResult = await prisma.$transaction(async (tx) => {
    const lockedRows = isIdentifierUuid
      ? await tx.$queryRaw`SELECT id FROM work_orders WHERE id = ${trimmedId} FOR UPDATE`
      : await tx.$queryRaw`SELECT id FROM work_orders WHERE wo_number = ${trimmedId.toUpperCase()} FOR UPDATE`;

    if (!lockedRows || lockedRows.length === 0) {
      const error = new Error(`Work order '${trimmedId}' not found.`);
      error.statusCode = 404;
      throw error;
    }

    const workOrder = await tx.workOrder.findUnique({
      where: { id: lockedRows[0].id },
      include: {
        tasks: { orderBy: { sequence: 'asc' } }
      }
    });

    // Serialize concurrent start/approve operations for the same aircraft tail
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${workOrder.aircraftTail}))`;

    // 4. Lifecycle State Guard: Must be in QA_REVIEW
    if (workOrder.status === 'COMPLETED') {
      const error = new Error(`CONFLICT: Work order '${workOrder.woNumber}' is already COMPLETED.`);
      error.statusCode = 409;
      throw error;
    }

    if (workOrder.status !== 'QA_REVIEW') {
      const error = new Error(
        `CONFLICT: Cannot approve work order '${workOrder.woNumber}' with status '${workOrder.status}'. Work order must be in QA_REVIEW.`
      );
      error.statusCode = 409;
      throw error;
    }

    // 5. Defense-in-Depth: Verify 100% Task Completion before Release
    const totalTasks = workOrder.tasks.length;
    const pendingTasks = workOrder.tasks.filter((t) => !t.isCompleted);

    if (totalTasks === 0 || pendingTasks.length > 0) {
      const error = new Error(
        `VALIDATION_ERROR: Cannot approve '${workOrder.woNumber}'. All checklist tasks must be completed (${pendingTasks.length} pending).`
      );
      error.statusCode = 400;
      throw error;
    }

    // 6. Concurrency-Safe Conditional Update
    const now = new Date();
    const actorName = (typeof requestingUser.name === 'string' && requestingUser.name.trim())
      ? requestingUser.name.trim()
      : userRole;

    const updateResult = await tx.workOrder.updateMany({
      where: {
        id: workOrder.id,
        status: 'QA_REVIEW'
      },
      data: {
        status: 'COMPLETED',
        completedAt: now
      }
    });

    if (updateResult.count !== 1) {
      const error = new Error('CONFLICT: Work order status was concurrently modified by another request. Please refresh and try again.');
      error.statusCode = 409;
      throw error;
    }

    // 7. Store Audit Log Entry (QA_APPROVED)
    const auditLog = await tx.workOrderAuditLog.create({
      data: {
        workOrderId: workOrder.id,
        action: 'QA_APPROVED',
        actorId: validatedUserId,
        actorName,
        actorRole: userRole,
        notes: trimmedNotes,
        affectedTaskIds: []
      }
    });

    // 8. Check if any other active Work Orders still exist on the same aircraft
    const otherActiveCount = await tx.workOrder.count({
      where: {
        aircraftTail: workOrder.aircraftTail,
        id: { not: workOrder.id },
        status: { in: ['ASSIGNED', 'IN_PROGRESS', 'QA_REVIEW'] }
      }
    });

    // 9. Return freshly updated Work Order with tasks & auditLogs
    const updatedOrder = await tx.workOrder.findUnique({
      where: { id: workOrder.id },
      include: {
        tasks: { orderBy: { sequence: 'asc' } },
        auditLogs: { orderBy: { createdAt: 'desc' } }
      }
    });

    return {
      workOrder: updatedOrder,
      auditLog,
      otherActiveCount
    };
  });

  // 10. ALWAYS sync with fleet-service after commit (releases lock + completes check)
  let fleetSync;
  try {
    const fleetResponse = await returnAircraftToService(txResult.workOrder.aircraftTail, {
      workOrderId: txResult.workOrder.id,
      woNumber: txResult.workOrder.woNumber,
      otherActiveWorkOrdersCount: txResult.otherActiveCount
    });

    fleetSync = {
      synced: true,
      ...(fleetResponse?.meta || {}),
      aircraftStatus: fleetResponse?.data?.status || null,
      healthScore: fleetResponse?.data?.healthScore ?? null
    };
   } catch (syncError) {
    console.error(
      ` [QA Approve Fleet Sync Failed] WO '${txResult.workOrder.woNumber}' (${txResult.workOrder.aircraftTail}):`,
      syncError.message
    );
    fleetSync = {
      synced: false,
      retryable: isRetryableError(syncError),
      statusCode: getStatusCode(syncError) ?? 503,
      otherActiveWorkOrdersCount: txResult.otherActiveCount,
      error: syncError.response?.data?.error || syncError.message
    };
  }

  return {
    workOrder: txResult.workOrder,
    auditLog: txResult.auditLog,
    fleetSync
  };
}


module.exports = {
  sendToQa,
  getQaReviewQueue,
  qaReject,
  qaApprove
};