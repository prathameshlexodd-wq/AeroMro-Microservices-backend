const prisma = require('../prisma');
const { getTemplateForCheckType } = require('../config/taskTemplates');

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
async function startWorkOrder(identifier, requestingUser) {
  if (!identifier || typeof identifier !== 'string') {
    throw new Error('VALIDATION_ERROR: Work order ID or number is required.');
  }

  const trimmed = identifier.trim();
  const workOrder = await prisma.workOrder.findFirst({
    where: {
      OR: [
        { id: trimmed },
        { woNumber: trimmed.toUpperCase() }
      ]
    },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });

  if (!workOrder) {
    const error = new Error(`Work order '${trimmed}' not found.`);
    error.statusCode = 404;
    throw error;
  }

  const userRole = (requestingUser.role || '').toUpperCase();
  const userId = requestingUser.id || requestingUser.userId;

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

  const now = new Date();
  return await prisma.workOrder.update({
    where: { id: workOrder.id },
    data: {
      status: 'IN_PROGRESS',
      startedAt: now
    },
    include: {
      tasks: { orderBy: { sequence: 'asc' } }
    }
  });
}

// Sub-services ke functions ko re-export karte hain taaki controller me koi change na karna pade!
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
  toggleTask
};