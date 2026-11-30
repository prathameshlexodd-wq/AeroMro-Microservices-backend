const prisma = require('../prisma');

/**
 * DAY 29: Assign Technician Manually (Manager Action)
 */
async function assignTechnician(workOrderId, technicianId) {
  const workOrder = await prisma.workOrder.findUnique({
    where: { id: workOrderId },
    include: { tasks: true }
  });

  if (!workOrder) {
    const err = new Error(`Work order with ID '${workOrderId}' not found`);
    err.statusCode = 404;
    throw err;
  }

  if (['COMPLETED', 'CANCELLED'].includes(workOrder.status)) {
    const err = new Error(`Cannot assign technician to a work order with status '${workOrder.status}'`);
    err.statusCode = 400;
    throw err;
  }

  // Inter-Service Role Verification (Query Gateway Auth Domain)
  const gatewayUrl = process.env.GATEWAY_URL || 'http://localhost:5000';
  const internalSecret = process.env.INTERNAL_SERVICE_SECRET || 'aeromro_internal_mesh_secret_key_2026';

  let technician;
  try {
    const response = await fetch(`${gatewayUrl}/api/auth/users/${technicianId}`, {
      method: 'GET',
      headers: {
        'x-internal-secret': internalSecret,
        'Content-Type': 'application/json'
      }
    });

    if (response.status === 404) {
      const err = new Error(`User with ID '${technicianId}' does not exist in the system`);
      err.statusCode = 404;
      throw err;
    }

    if (!response.ok) {
      const err = new Error('Failed to verify technician identity with Auth service');
      err.statusCode = 502;
      throw err;
    }

    const result = await response.json();
    technician = result.data;
  } catch (fetchErr) {
    if (fetchErr.statusCode) throw fetchErr;
    const err = new Error(`Auth verification service unavailable: ${fetchErr.message}`);
    err.statusCode = 503;
    throw err;
  }

  if (technician.role !== 'TECHNICIAN') {
    const err = new Error(
      `Role mismatch: User '${technician.name}' has role '${technician.role}'. Only users with role 'TECHNICIAN' can be assigned to maintenance tasks.`
    );
    err.statusCode = 400;
    throw err;
  }

  const updatedWorkOrder = await prisma.$transaction(async (tx) => {
    await tx.workOrderTask.updateMany({
      where: { workOrderId: workOrder.id },
      data: {
        assignedToId: technician.id,
        assignedToName: technician.name
      }
    });

    return await tx.workOrder.update({
      where: { id: workOrder.id },
      data: {
        assignedToId: technician.id,
        assignedToName: technician.name,
        status: 'ASSIGNED'
      },
      include: {
        tasks: { orderBy: { sequence: 'asc' } }
      }
    });
  });

  return updatedWorkOrder;
}

/**
 * DAY 30: Query active workload per technician
 */
async function getTechnicianWorkloads() {
  const gatewayUrl = process.env.GATEWAY_URL || 'http://localhost:5000';
  const internalSecret = process.env.INTERNAL_SERVICE_SECRET || 'aeromro_internal_mesh_secret_key_2026';

  const response = await fetch(`${gatewayUrl}/api/auth/technicians`, {
    headers: {
      'x-internal-secret': internalSecret,
      'Content-Type': 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error('Failed to fetch technicians from Auth service');
  }

  const { data: technicians } = await response.json();

  const activeOrders = await prisma.workOrder.findMany({
    where: {
      status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
      assignedToId: { not: null }
    },
    select: {
      assignedToId: true,
      status: true,
      priority: true
    }
  });

  const loadMap = {};
  for (const tech of technicians) {
    loadMap[tech.id] = {
      technicianId: tech.id,
      name: tech.name,
      email: tech.email,
      role: tech.role,
      assignedCount: 0,
      inProgressCount: 0,
      totalActiveLoad: 0,
      hasCriticalOrder: false
    };
  }

  for (const order of activeOrders) {
    if (loadMap[order.assignedToId]) {
      if (order.status === 'ASSIGNED') loadMap[order.assignedToId].assignedCount++;
      if (order.status === 'IN_PROGRESS') loadMap[order.assignedToId].inProgressCount++;
      loadMap[order.assignedToId].totalActiveLoad++;
      if (order.priority === 'CRITICAL') {
        loadMap[order.assignedToId].hasCriticalOrder = true;
      }
    }
  }

  return Object.values(loadMap).sort((a, b) => a.totalActiveLoad - b.totalActiveLoad);
}

/**
 * DAY 30: Automated Least-Loaded Technician Routing
 */
async function autoAssignLeastLoadedTechnician(workOrderId) {
  const workOrder = await prisma.workOrder.findUnique({
    where: { id: workOrderId },
    include: { tasks: true }
  });

  if (!workOrder) {
    const err = new Error(`Work order '${workOrderId}' not found`);
    err.statusCode = 404;
    throw err;
  }

  if (['COMPLETED', 'CANCELLED'].includes(workOrder.status)) {
    const err = new Error(`Cannot assign a technician to a '${workOrder.status}' work order`);
    err.statusCode = 400;
    throw err;
  }

  const sortedWorkloads = await getTechnicianWorkloads();
  if (sortedWorkloads.length === 0) {
    const err = new Error('No active technicians found in the system for automatic assignment');
    err.statusCode = 503;
    throw err;
  }

  const leastLoaded = sortedWorkloads[0];
  console.log(`🤖 [Auto-Assign Engine] Routing ${workOrder.woNumber} to least-loaded tech: ${leastLoaded.name} (Active: ${leastLoaded.totalActiveLoad})`);

  return await assignTechnician(workOrder.id, leastLoaded.technicianId);
}

module.exports = {
  assignTechnician,
  getTechnicianWorkloads,
  autoAssignLeastLoadedTechnician
};