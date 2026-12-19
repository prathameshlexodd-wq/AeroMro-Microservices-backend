const prisma = require('../prisma');
const { Prisma } = require('@prisma/client');
const { getTemplateForCheckType } = require('../config/taskTemplates');
const { lockAircraftForMaintenance } = require('../clients/fleet.client');
const WO_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Sub-services import
const { initWorkOrderSequence, generateWorkOrderNumber } = require('./sequence.service');
const { normalizeTasks, toggleTask } = require('./task.service');
const { assignTechnician, getTechnicianWorkloads, autoAssignLeastLoadedTechnician } = require('./assignment.service');

/**
 * 1. Template Preview Helper
 */
function getTemplatePreview(checkType) {
  const template = getTemplateForCheckType(checkType);
  return {
    checkType: checkType.toUpperCase(),
    category: template.category,
    defaultPriority: template.defaultPriority,
    titlePrefix: template.titlePrefix,
    recommendedTasks: template.tasks.map((task, idx) => ({
      sequence: idx + 1,
      taskDescription: task
    }))
  };
}

/**
 * 2. Create Work Order (Manual)
 */
async function createWorkOrder(payload, userContext) {
  const {
    aircraftTail,
    aircraftId,
    title,
    description,
    priority = 'MEDIUM',
    category = 'INSPECTION',
    assignedToId,
    assignedToName,
    tasks = []
  } = payload;

  if (!aircraftTail || typeof aircraftTail !== 'string' || aircraftTail.trim().length === 0) {
    throw new Error('VALIDATION_ERROR: aircraftTail is required');
  }
  if (!title || typeof title !== 'string' || title.trim().length === 0) {
    throw new Error('VALIDATION_ERROR: title is required');
  }

  const validPriorities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
  const normalizedPriority = String(priority).toUpperCase();
  if (!validPriorities.includes(normalizedPriority)) {
    throw new Error(`VALIDATION_ERROR: Invalid priority. Allowed values: [${validPriorities.join(', ')}]`);
  }

  const validCategories = ['PREVENTIVE', 'CORRECTIVE', 'INSPECTION'];
  const normalizedCategory = String(category).toUpperCase();
  if (!validCategories.includes(normalizedCategory)) {
    throw new Error(`VALIDATION_ERROR: Invalid category. Allowed values: [${validCategories.join(', ')}]`);
  }

  const formattedTasks = normalizeTasks(tasks);
  const createdById = userContext?.id || null;
  const createdByName = userContext?.email || userContext?.role || 'SYSTEM';

  const allocatedWoNumber = await generateWorkOrderNumber();

  return await prisma.workOrder.create({
    data: {
      woNumber: allocatedWoNumber,
      aircraftTail: aircraftTail.trim().toUpperCase(),
      aircraftId: aircraftId || null,
      title: title.trim(),
      description: description ? description.trim() : null,
      priority: normalizedPriority,
      category: normalizedCategory,
      status: 'ASSIGNED',
      assignedToId: assignedToId || null,
      assignedToName: assignedToName || null,
      createdById,
      createdByName,
      tasks: formattedTasks.length > 0 ? {
        create: formattedTasks
      } : undefined
    },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });
}

/**
 * 3. Semi-Automated Work Order Generator (Manager In The Loop)
 */
async function autoGenerateWorkOrder(payload, userContext) {
  const {
    aircraftTail,
    aircraftId,
    checkType = 'A_CHECK',
    priority,
    title,
    description,
    tasks
  } = payload;

  if (!aircraftTail || typeof aircraftTail !== 'string' || aircraftTail.trim().length === 0) {
    throw new Error('VALIDATION_ERROR: aircraftTail is required');
  }

  const normalizedTail = aircraftTail.trim().toUpperCase();
  const normalizedCheck = String(checkType).toUpperCase();
  const template = getTemplateForCheckType(normalizedCheck);

  let tasksToCreate = [];
  if (Array.isArray(tasks) && tasks.length > 0) {
    tasksToCreate = normalizeTasks(tasks);
  } else {
    tasksToCreate = template.tasks.map((taskDesc, index) => ({
      sequence: index + 1,
      taskDescription: taskDesc,
      isCompleted: false
    }));
  }

  const finalPriority = (priority ? String(priority).toUpperCase() : template.defaultPriority);
  const finalTitle = title ? title.trim() : `${template.titlePrefix} - [${normalizedTail}]`;
  const finalDescription = description
    ? description.trim()
    : `Event-driven maintenance check triggered by ${normalizedCheck} threshold.`;

  const existingActiveOrder = await prisma.workOrder.findFirst({
    where: {
      aircraftTail: normalizedTail,
      status: { in: ['ASSIGNED', 'IN_PROGRESS', 'QA_REVIEW'] }
    },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });

  if (existingActiveOrder) {
    return {
      isExisting: true,
      message: `Active work order ${existingActiveOrder.woNumber} already exists for ${normalizedTail}.`,
      workOrder: existingActiveOrder
    };
  }

  const allocatedWoNumber = await generateWorkOrderNumber();
  const createdById = userContext?.id || null;
  const createdByName = userContext?.email || userContext?.role || 'SYSTEM';

  const newWorkOrder = await prisma.workOrder.create({
    data: {
      woNumber: allocatedWoNumber,
      aircraftTail: normalizedTail,
      aircraftId: aircraftId || null,
      title: finalTitle,
      description: finalDescription,
      priority: finalPriority,
      category: template.category,
      status: 'ASSIGNED',
      createdById,
      createdByName,
      tasks: {
        create: tasksToCreate
      }
    },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });

  return {
    isExisting: false,
    message: `Work order generated successfully with ${tasksToCreate.length} tasks.`,
    workOrder: newWorkOrder
  };
}

/**
 * 4. Get All Work Orders (Search, Filter, Pagination)
 */
async function getAllWorkOrders(query = {}) {
  const {
    page = 1,
    limit = 10,
    status,
    priority,
    aircraftTail,
    assignedToId,
    sortBy = 'createdAt',
    sortOrder = 'desc'
  } = query;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
  const skip = (pageNum - 1) * take;

  const where = {};
  if (status) where.status = String(status).toUpperCase();
  if (priority) where.priority = String(priority).toUpperCase();
  if (aircraftTail) where.aircraftTail = { contains: aircraftTail.trim().toUpperCase(), mode: 'insensitive' };
  if (assignedToId) where.assignedToId = assignedToId;

  const [totalCount, workOrders] = await Promise.all([
    prisma.workOrder.count({ where }),
    prisma.workOrder.findMany({
      where,
      skip,
      take,
      orderBy: { [sortBy]: sortOrder.toLowerCase() === 'asc' ? 'asc' : 'desc' },
      include: {
        tasks: { orderBy: { sequence: 'asc' } }
      }
    })
  ]);

  return {
    data: workOrders,
    pagination: {
      total: totalCount,
      page: pageNum,
      limit: take,
      totalPages: Math.ceil(totalCount / take)
    }
  };
}

/**
 * 5. Get Work Order By ID or WO Number
 */
async function getWorkOrderById(idOrNumber) {
  if (!idOrNumber) return null;
  const isWoNumber = idOrNumber.startsWith('WO-');

  return await prisma.workOrder.findFirst({
    where: isWoNumber ? { woNumber: idOrNumber } : { id: idOrNumber },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });
}

/**
 * 6. DAY 31: Technician Personal Work Queue
 */
async function getMyWorkOrders(technicianId) {
  if (!technicianId) {
    throw new Error('VALIDATION_ERROR: technicianId is required');
  }

  const workOrders = await prisma.workOrder.findMany({
    where: { assignedToId: technicianId },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const priorityWeight = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  const sortByPriorityAndDate = (a, b) => {
    const weightDiff = (priorityWeight[b.priority] || 0) - (priorityWeight[a.priority] || 0);
    if (weightDiff !== 0) return weightDiff;
    return new Date(b.createdAt) - new Date(a.createdAt);
  };

  const formatOrder = (wo) => {
    const totalTasks = wo.tasks.length;
    const completedTasks = wo.tasks.filter((t) => t.isCompleted).length;
    const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    return {
      id: wo.id,
      woNumber: wo.woNumber,
      aircraftTail: wo.aircraftTail,
      title: wo.title,
      description: wo.description,
      priority: wo.priority,
      status: wo.status,
      category: wo.category,
      createdAt: wo.createdAt,
      startedAt: wo.startedAt,
      completedAt: wo.completedAt,
      progress: { totalTasks, completedTasks, progressPercentage },
      tasks: wo.tasks
    };
  };

  const inProgressList = workOrders.filter((wo) => wo.status === 'IN_PROGRESS').map(formatOrder).sort(sortByPriorityAndDate);
  const upNextList = workOrders.filter((wo) => wo.status === 'ASSIGNED').map(formatOrder).sort(sortByPriorityAndDate);
  const qaReviewList = workOrders.filter((wo) => wo.status === 'QA_REVIEW').map(formatOrder).sort(sortByPriorityAndDate);
  const completedList = workOrders.filter((wo) => wo.status === 'COMPLETED').map(formatOrder).sort((a, b) => new Date(b.completedAt || b.createdAt) - new Date(a.completedAt || a.createdAt));

  return {
    summary: {
      totalActive: inProgressList.length + upNextList.length,
      inProgressCount: inProgressList.length,
      upNextCount: upNextList.length,
      qaReviewCount: qaReviewList.length,
      completedCount: completedList.length
    },
    data: {
      inProgress: inProgressList,
      upNext: upNextList,
      qaReview: qaReviewList,
      completed: completedList
    }
  };
}

/**
 * 7. DAY 33: Start Work Lifecycle Transition
 */
/**
 * 7. DAY 33 + DAY 43: Start Work Lifecycle Transition & Strict Aircraft Maintenance Lock
 */
async function startWorkOrder(identifier, requestingUser) {
  if (!requestingUser || typeof requestingUser !== 'object') {
    const error = new Error('UNAUTHORIZED: Authentication context is missing.');
    error.statusCode = 401;
    throw error;
  }

  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    throw new Error('VALIDATION_ERROR: Work order ID or number is required.');
  }

  const trimmed = identifier.trim();
  const isUuid = WO_UUID_REGEX.test(trimmed);
  const userRole = typeof requestingUser.role === 'string' ? requestingUser.role.trim().toUpperCase() : '';
  const userId = requestingUser.id ?? requestingUser.userId;

  const updatedWorkOrder = await prisma.$transaction(async (tx) => {
    const lockedRows = isUuid
      ? await tx.$queryRaw`SELECT id, aircraft_tail FROM work_orders WHERE id = ${trimmed} FOR UPDATE`
      : await tx.$queryRaw`SELECT id, aircraft_tail FROM work_orders WHERE wo_number = ${trimmed.toUpperCase()} FOR UPDATE`;

    if (!lockedRows || lockedRows.length === 0) {
      const error = new Error(`Work order '${trimmed}' not found.`);
      error.statusCode = 404;
      throw error;
    }

    const lockedTail = lockedRows[0].aircraft_tail;
    if (lockedTail) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockedTail}))`;
    }

    const workOrder = await tx.workOrder.findUnique({
      where: { id: lockedRows[0].id },
      include: { tasks: { orderBy: { sequence: 'asc' } } }
    });

    const isAssignedTech = workOrder.assignedToId && workOrder.assignedToId === userId;
    const isManagerOrAdmin = ['MANAGER', 'ADMIN'].includes(userRole);

    if (!isAssignedTech && !isManagerOrAdmin) {
      const error = new Error('FORBIDDEN: Only the assigned technician or a manager can start this work order.');
      error.statusCode = 403;
      throw error;
    }

    if (workOrder.status === 'IN_PROGRESS') {
      const error = new Error(`CONFLICT: Work order '${workOrder.woNumber}' is already IN_PROGRESS (Started at: ${workOrder.startedAt}).`);
      error.statusCode = 409;
      throw error;
    }

    if (workOrder.status !== 'ASSIGNED') {
      const error = new Error(`CONFLICT: Cannot start work order with status '${workOrder.status}'. Only ASSIGNED orders can be started.`);
      error.statusCode = 409;
      throw error;
    }

    const conflictingActiveWo = await tx.workOrder.findFirst({
      where: {
        aircraftTail: workOrder.aircraftTail,
        status: 'IN_PROGRESS',
        id: { not: workOrder.id }
      },
      select: { woNumber: true }
    });

    if (conflictingActiveWo) {
      const error = new Error(
        `CONFLICT: Aircraft '${workOrder.aircraftTail}' already has an active work order '${conflictingActiveWo.woNumber}' IN_PROGRESS.`
      );
      error.statusCode = 409;
      throw error;
    }

    const now = new Date();
    const updateResult = await tx.workOrder.updateMany({
      where: { id: workOrder.id, status: 'ASSIGNED' },
      data: { status: 'IN_PROGRESS', startedAt: now }
    });

    if (updateResult.count !== 1) {
      const error = new Error('CONFLICT: Work order status changed concurrently. Please refresh and try again.');
      error.statusCode = 409;
      throw error;
    }

    return await tx.workOrder.findUnique({
      where: { id: workOrder.id },
      include: { tasks: { orderBy: { sequence: 'asc' } } }
    });
  });

  const targetAircraft = updatedWorkOrder.aircraftId || updatedWorkOrder.aircraftTail;
  try {
    const syncRes = await lockAircraftForMaintenance(targetAircraft, {
      workOrderId: updatedWorkOrder.id,
      woNumber: updatedWorkOrder.woNumber
    });

    return {
      ...updatedWorkOrder,
      fleetSync: {
        synced: true,
        aircraftIdentifier: targetAircraft,
        aircraftStatus: syncRes?.data?.status || 'IN_MAINTENANCE',
        alreadyLocked: Boolean(syncRes?.alreadyLocked),
        previousStatus: syncRes?.previousStatus || null
      }
    };
  } catch (syncError) {
    console.error(`❌ [Day 43 Fleet Sync] Lock failed for '${targetAircraft}'. Rolling back ${updatedWorkOrder.woNumber} to ASSIGNED.`);
    try {
      await prisma.workOrder.updateMany({
        where: { id: updatedWorkOrder.id, status: 'IN_PROGRESS' },
        data: { status: 'ASSIGNED', startedAt: null }
      });
    } catch (rollbackErr) {
      console.error(`🚨 [CRITICAL] Rollback failed for ${updatedWorkOrder.woNumber}:`, rollbackErr.message);
    }

    const propagatedError = new Error(
      syncError.statusCode === 409
        ? `CONFLICT: Cannot start work order because aircraft '${targetAircraft}' could not be locked in Fleet Service.`
        : `SERVICE_UNAVAILABLE: Unable to lock aircraft '${targetAircraft}' in Fleet Service. Work order start rolled back.`,
      { cause: syncError }
    );
    propagatedError.statusCode = syncError.statusCode || 503;
    throw propagatedError;
  }
}

const WO_VALID_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'QA_REVIEW', 'COMPLETED', 'CANCELLED'];
const WO_VALID_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const WO_VALID_CATEGORIES = ['PREVENTIVE', 'CORRECTIVE', 'INSPECTION'];
const WO_VALID_SORT_FIELDS = ['priority', 'createdAt', 'woNumber'];

/**
 * Helper: Flexible Date Parser (Accepts YYYY-MM-DD or ISO Timestamps)
 */
function parseWorkOrderDateFilter(dateStr, isEndOfDay = false) {
  if (typeof dateStr !== 'string' || !dateStr.trim()) {
    return { isValid: false, error: 'Date must be a non-empty string.' };
  }
  const trimmed = dateStr.trim();
  const dateObj = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}${isEndOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`)
    : new Date(trimmed);

  if (Number.isNaN(dateObj.getTime())) {
    return {
      isValid: false,
      error: `Invalid date format '${dateStr}'. Expected 'YYYY-MM-DD' or ISO timestamp.`
    };
  }
  return { isValid: true, date: dateObj };
}

/**
 * 4. DAY 39: Work Order Search, Filter, Priority-Sorted API + Status Summaries
 * Dev 1: Filters for status, aircraftTail, priority, category, assignedToId, search, startDate, endDate
 * Dev 2: Default sorting by Priority (CRITICAL first) and creation date
 * Snapshot: RepeatableRead transaction for consistent globalStatusSummary & filteredStatusSummary
 */
async function getAllWorkOrders(query = {}) {
  const {
    page = '1',
    limit = '10',
    status,
    priority,
    category,
    aircraftTail,
    assignedToId,
    search,
    startDate,
    endDate,
    sortBy = 'priority',
    sortOrder = 'desc'
  } = query;

  // Guard against duplicate array query params (e.g. ?status=A&status=B)
  for (const val of [page, limit, status, priority, category, aircraftTail, assignedToId, search, startDate, endDate, sortBy, sortOrder]) {
    if (Array.isArray(val)) {
      const error = new Error('VALIDATION_ERROR: Duplicate array query parameters are not allowed.');
      error.statusCode = 400;
      throw error;
    }
  }

  // 1. Strict Pagination Validation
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

  // 2. Build Parameterized Filter Conditions
  const conditions = [Prisma.sql`1 = 1`];

  if (status !== undefined && String(status).trim() !== '') {
    const normalizedStatus = String(status).trim().toUpperCase();
    if (!WO_VALID_STATUSES.includes(normalizedStatus)) {
      const error = new Error(`VALIDATION_ERROR: Invalid status '${status}'. Allowed: [${WO_VALID_STATUSES.join(', ')}]`);
      error.statusCode = 400;
      throw error;
    }
    conditions.push(Prisma.sql`status = ${normalizedStatus}::"WoStatus"`);
  }

  if (priority !== undefined && String(priority).trim() !== '') {
    const normalizedPriority = String(priority).trim().toUpperCase();
    if (!WO_VALID_PRIORITIES.includes(normalizedPriority)) {
      const error = new Error(`VALIDATION_ERROR: Invalid priority '${priority}'. Allowed: [${WO_VALID_PRIORITIES.join(', ')}]`);
      error.statusCode = 400;
      throw error;
    }
    conditions.push(Prisma.sql`priority = ${normalizedPriority}::"WoPriority"`);
  }

  if (category !== undefined && String(category).trim() !== '') {
    const normalizedCategory = String(category).trim().toUpperCase();
    if (!WO_VALID_CATEGORIES.includes(normalizedCategory)) {
      const error = new Error(`VALIDATION_ERROR: Invalid category '${category}'. Allowed: [${WO_VALID_CATEGORIES.join(', ')}]`);
      error.statusCode = 400;
      throw error;
    }
    conditions.push(Prisma.sql`category = ${normalizedCategory}::"WoCategory"`);
  }

  if (aircraftTail !== undefined && String(aircraftTail).trim() !== '') {
    const escapedTail = String(aircraftTail).trim().replace(/[%_\\]/g, '\\$&');
    conditions.push(Prisma.sql`aircraft_tail ILIKE ${'%' + escapedTail + '%'}`);
  }

  if (assignedToId !== undefined && String(assignedToId).trim() !== '') {
    const trimmedTechId = String(assignedToId).trim();
    if (!WO_UUID_REGEX.test(trimmedTechId)) {
      const error = new Error("VALIDATION_ERROR: 'assignedToId' must be a valid UUID.");
      error.statusCode = 400;
      throw error;
    }
    conditions.push(Prisma.sql`assigned_to_id = ${trimmedTechId}`);
  }

  if (search !== undefined && String(search).trim() !== '') {
    const escapedSearch = String(search).trim().replace(/[%_\\]/g, '\\$&');
    const pattern = `%${escapedSearch}%`;
    conditions.push(
      Prisma.sql`(wo_number ILIKE ${pattern} OR title ILIKE ${pattern} OR aircraft_tail ILIKE ${pattern})`
    );
  }

  // Date-Range Filters (createdAt)
  let parsedStartDate = null;
  let parsedEndDate = null;

  if (startDate !== undefined && String(startDate).trim() !== '') {
    const parsed = parseWorkOrderDateFilter(String(startDate), false);
    if (!parsed.isValid) {
      const error = new Error(`VALIDATION_ERROR: startDate: ${parsed.error}`);
      error.statusCode = 400;
      throw error;
    }
    parsedStartDate = parsed.date;
  }

  if (endDate !== undefined && String(endDate).trim() !== '') {
    const parsed = parseWorkOrderDateFilter(String(endDate), true);
    if (!parsed.isValid) {
      const error = new Error(`VALIDATION_ERROR: endDate: ${parsed.error}`);
      error.statusCode = 400;
      throw error;
    }
    parsedEndDate = parsed.date;
  }

  if (parsedStartDate && parsedEndDate && parsedStartDate > parsedEndDate) {
    const error = new Error('VALIDATION_ERROR: startDate cannot be later than endDate.');
    error.statusCode = 400;
    throw error;
  }

  if (parsedStartDate) {
    conditions.push(Prisma.sql`created_at >= ${parsedStartDate}`);
  }
  if (parsedEndDate) {
    conditions.push(Prisma.sql`created_at <= ${parsedEndDate}`);
  }

  const whereSql = Prisma.join(conditions, ' AND ');

  // 3. Whitelisted Sorting Validation (Default: CRITICAL first, then newest createdAt)
  const normalizedSortBy = String(sortBy || 'priority').trim();
  if (!WO_VALID_SORT_FIELDS.includes(normalizedSortBy)) {
    const error = new Error(`VALIDATION_ERROR: Invalid sortBy '${sortBy}'. Allowed: [${WO_VALID_SORT_FIELDS.join(', ')}]`);
    error.statusCode = 400;
    throw error;
  }

  const normalizedSortOrder = String(sortOrder || 'desc').trim().toLowerCase();
  if (!['asc', 'desc'].includes(normalizedSortOrder)) {
    const error = new Error('VALIDATION_ERROR: Invalid sortOrder. Allowed: [asc, desc]');
    error.statusCode = 400;
    throw error;
  }

  let orderBySql;
  switch (normalizedSortBy) {
    case 'createdAt':
      orderBySql = normalizedSortOrder === 'asc'
        ? Prisma.sql`created_at ASC`
        : Prisma.sql`created_at DESC`;
      break;
    case 'woNumber':
      orderBySql = normalizedSortOrder === 'asc'
        ? Prisma.sql`wo_number ASC`
        : Prisma.sql`wo_number DESC`;
      break;
    case 'priority':
    default:
      // Dev 2: Sort by Business Priority (CRITICAL -> HIGH -> MEDIUM -> LOW), then Creation Date
      orderBySql = Prisma.sql`
        CASE priority::text
          WHEN 'CRITICAL' THEN 1
          WHEN 'HIGH' THEN 2
          WHEN 'MEDIUM' THEN 3
          WHEN 'LOW' THEN 4
          ELSE 5
        END ASC,
        created_at DESC
      `;
      break;
  }

  // Helper to build status summary object
  const buildStatusSummary = (breakdownRows) => {
    const counts = { ASSIGNED: 0, IN_PROGRESS: 0, QA_REVIEW: 0, COMPLETED: 0, CANCELLED: 0 };
    let totalOrders = 0;
    for (const row of breakdownRows) {
      const countVal = Number(row.count || 0);
      if (counts[row.status] !== undefined) {
        counts[row.status] = countVal;
        totalOrders += countVal;
      }
    }
    return {
      total: totalOrders,
      withTechnician: counts.ASSIGNED + counts.IN_PROGRESS,
      assigned: counts.ASSIGNED,
      inProgress: counts.IN_PROGRESS,
      withQa: counts.QA_REVIEW,
      completed: counts.COMPLETED,
      cancelled: counts.CANCELLED
    };
  };

  // 4. True Consistent Snapshot Read using RepeatableRead Isolation Level
  const { totalCount, globalStatusSummary, filteredStatusSummary, rows, tasks } =
    await prisma.$transaction(
      async (tx) => {
        const [totalCountRows, globalRows, filteredRows, orderRows] = await Promise.all([
          tx.$queryRaw(Prisma.sql`
            SELECT COUNT(*)::int AS total
            FROM work_orders
            WHERE ${whereSql};
          `),
          tx.$queryRaw(Prisma.sql`
            SELECT status::text AS status, COUNT(*)::int AS count
            FROM work_orders
            GROUP BY status;
          `),
          tx.$queryRaw(Prisma.sql`
            SELECT status::text AS status, COUNT(*)::int AS count
            FROM work_orders
            WHERE ${whereSql}
            GROUP BY status;
          `),
          tx.$queryRaw(Prisma.sql`
            SELECT
              id, wo_number, aircraft_id, aircraft_tail, category::text, title, description,
              priority::text, status::text, assigned_to_id, assigned_to_name,
              created_by_id, created_by_name, rejection_notes, rejected_at,
              rejected_by_id, rejected_by_name, created_at, started_at,
              submitted_for_qa_at, completed_at
            FROM work_orders
            WHERE ${whereSql}
            ORDER BY ${orderBySql}
            LIMIT ${pageSize} OFFSET ${offset};
          `)
        ]);

        const orderIds = orderRows.map((r) => r.id);
        const taskRows = orderIds.length > 0
          ? await tx.workOrderTask.findMany({
              where: { workOrderId: { in: orderIds } },
              orderBy: { sequence: 'asc' }
            })
          : [];

        return {
          totalCount: Number(totalCountRows[0]?.total || 0),
          globalStatusSummary: buildStatusSummary(globalRows),
          filteredStatusSummary: buildStatusSummary(filteredRows),
          rows: orderRows,
          tasks: taskRows
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );

  // 5. Group tasks & format orders
  const tasksByOrder = {};
  for (const t of tasks) {
    if (!tasksByOrder[t.workOrderId]) tasksByOrder[t.workOrderId] = [];
    tasksByOrder[t.workOrderId].push(t);
  }

  const formattedOrders = rows.map((wo) => {
    const orderTasks = tasksByOrder[wo.id] || [];
    const totalTasks = orderTasks.length;
    const completedTasks = orderTasks.filter((t) => t.isCompleted).length;
    const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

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
      createdById: wo.created_by_id,
      createdByName: wo.created_by_name,
      rejectionNotes: wo.rejection_notes,
      rejectedAt: wo.rejected_at,
      rejectedById: wo.rejected_by_id,
      rejectedByName: wo.rejected_by_name,
      createdAt: wo.created_at,
      startedAt: wo.started_at,
      submittedForQaAt: wo.submitted_for_qa_at,
      completedAt: wo.completed_at,
      progress: { totalTasks, completedTasks, progressPercentage },
      tasks: orderTasks
    };
  });

  return {
    globalStatusSummary,
    filteredStatusSummary,
    data: formattedOrders,
    pagination: {
      total: totalCount,
      page: pageNum,
      limit: pageSize,
      totalPages: Math.ceil(totalCount / pageSize)
    }
  };
}

async function getWorkOrderSummary() {
  const ACTIVE_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'QA_REVIEW'];

  const [statusCounts, priorityCounts] = await Promise.all([
    prisma.workOrder.groupBy({
      by: ['status'],
      _count: { status: true }
    }),
    prisma.workOrder.groupBy({
      by: ['priority'],
      where: { status: { in: ACTIVE_STATUSES } },
      _count: { priority: true }
    })
  ]);

  const pipeline = { ASSIGNED: 0, IN_PROGRESS: 0, QA_REVIEW: 0, COMPLETED: 0 };
  for (const row of statusCounts) {
    if (pipeline[row.status] !== undefined) {
      pipeline[row.status] = Number(row._count?.status || 0);
    }
  }

  const activePriority = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const row of priorityCounts) {
    if (activePriority[row.priority] !== undefined) {
      activePriority[row.priority] = Number(row._count?.priority || 0);
    }
  }

  return { pipeline, activePriority };
}
module.exports = {
  // Sequence
  initWorkOrderSequence,
  generateWorkOrderNumber,
  // Templates & CRUD
  getTemplatePreview,
  createWorkOrder,
  autoGenerateWorkOrder,
  getAllWorkOrders,
  getWorkOrderById,
  // Assignment
  assignTechnician,
  getTechnicianWorkloads,
  autoAssignLeastLoadedTechnician,
  // Execution Lifecycle
  getMyWorkOrders,
  startWorkOrder,
  // Tasks
  toggleTask,
  getWorkOrderSummary
};