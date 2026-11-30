const prisma = require('../prisma');

/**
 * Helper: Format & Validate Checklist Tasks
 */
function normalizeTasks(tasksArray) {
  if (!Array.isArray(tasksArray)) return [];
  return tasksArray.map((taskItem, index) => {
    let taskDescription = '';
    if (typeof taskItem === 'string') {
      taskDescription = taskItem.trim();
    } else if (typeof taskItem === 'object' && taskItem !== null) {
      taskDescription = (taskItem.taskDescription || taskItem.description || '').trim();
    }

    if (!taskDescription) {
      throw new Error(`VALIDATION_ERROR: Task at step ${index + 1} cannot be empty.`);
    }

    return {
      sequence: index + 1,
      taskDescription,
      isCompleted: false
    };
  });
}

/**
 * DAY 34: Task Checklist Toggle & Progress Recalculation Engine
 * Dev 1: Toggle isCompleted (true/false) and set completedAt timestamp
 * Dev 2: Recalculate and return live progress percentage of the parent work order
 */
async function toggleTask(taskId, requestingUser) {
  if (!taskId || typeof taskId !== 'string') {
    throw new Error('VALIDATION_ERROR: Task ID is required.');
  }

  // 1. Fetch Task along with its parent Work Order
  const task = await prisma.workOrderTask.findUnique({
    where: { id: taskId.trim() },
    include: {
      workOrder: {
        include: {
          tasks: {
            orderBy: { sequence: 'asc' }
          }
        }
      }
    }
  });

  if (!task) {
    const error = new Error(`Task '${taskId}' not found.`);
    error.statusCode = 404;
    throw error;
  }

  const parentWo = task.workOrder;

  // 2. Authorization Guard: Only assigned technician or Manager/Admin
  const userRole = (requestingUser.role || '').toUpperCase();
  const userId = requestingUser.id || requestingUser.userId;

  const isAssignedTech = parentWo.assignedToId && parentWo.assignedToId === userId;
  const isManagerOrAdmin = ['MANAGER', 'ADMIN'].includes(userRole);

  if (!isAssignedTech && !isManagerOrAdmin) {
    const error = new Error('FORBIDDEN: Only the assigned technician or a manager can modify this checklist.');
    error.statusCode = 403;
    throw error;
  }

  // 3. Operational State Guard: Must be IN_PROGRESS
  if (parentWo.status !== 'IN_PROGRESS') {
    const error = new Error(`CONFLICT: Cannot toggle task. Work order '${parentWo.woNumber}' is currently ${parentWo.status}. Work must be IN_PROGRESS.`);
    error.statusCode = 409;
    throw error;
  }

  // 4. Dev 1: Toggle State & CompletedAt
  const nextIsCompleted = !task.isCompleted;
  const now = new Date();

  const updatedTask = await prisma.workOrderTask.update({
    where: { id: task.id },
    data: {
      isCompleted: nextIsCompleted,
      completedAt: nextIsCompleted ? now : null,
      assignedToId: nextIsCompleted ? userId : null,
      assignedToName: nextIsCompleted ? (requestingUser.name || 'Technician') : null
    }
  });

  // 5. Dev 2: Recalculate Live Progress Percentage
  const allTasks = await prisma.workOrderTask.findMany({
    where: { workOrderId: parentWo.id },
    orderBy: { sequence: 'asc' }
  });

  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter(t => t.isCompleted).length;
  const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  return {
    toggledTask: updatedTask,
    workOrderId: parentWo.id,
    woNumber: parentWo.woNumber,
    workOrderStatus: parentWo.status,
    progress: {
      totalTasks,
      completedTasks,
      remainingTasks: totalTasks - completedTasks,
      progressPercentage,
      isFullyCompleted: completedTasks === totalTasks
    },
    tasks: allTasks
  };
}

module.exports = {
  normalizeTasks,
  toggleTask
};