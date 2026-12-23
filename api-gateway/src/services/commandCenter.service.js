const FLEET_SERVICE_URL = process.env.FLEET_SERVICE_URL || 'http://localhost:5001';
const WO_SERVICE_URL =
  process.env.WORK_ORDERS_SERVICE_URL || process.env.WO_SERVICE_URL || 'http://localhost:5002';
const REQUEST_TIMEOUT_MS = 30000;
const PAGE_LIMIT = 100;
const MAX_PAGINATION_PAGES = 20;

const CHECK_PRIORITY = {
  OVERDUE: 1,
  DUE: 2,
  IN_PROGRESS: 3,
  SCHEDULED: 4,
};

function safeNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function buildInternalHeaders(user) {
  if (!user || !user.userId || !user.role) {
    const err = new Error('Authenticated user context is missing.');
    err.statusCode = 401;
    throw err;
  }

  const internalSecret = process.env.INTERNAL_SERVICE_SECRET;
  if (typeof internalSecret !== 'string' || !internalSecret.trim()) {
    throw new Error('INTERNAL_SERVICE_SECRET is not configured on API Gateway.');
  }

  return {
    'Content-Type': 'application/json',
    'x-internal-secret': internalSecret.trim(),
    'x-user-id': String(user.userId),
    'x-user-role': String(user.role).toUpperCase(),
    ...(user.email ? { 'x-user-email': String(user.email) } : {}),
  };
}

async function fetchJson(url, headers) {
  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const err = new Error(
      errBody?.message || errBody?.error || `Upstream HTTP ${response.status}`
    );
    err.statusCode = response.status;
    throw err;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error('Upstream returned a non-JSON response.');
  }

  const body = await response.json();
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Invalid upstream JSON payload.');
  }

  return body;
}

async function fetchAllPages(basePathWithQuery, headers) {
  const separator = basePathWithQuery.includes('?') ? '&' : '?';
  const firstPage = await fetchJson(
    `${basePathWithQuery}${separator}page=1&limit=${PAGE_LIMIT}`,
    headers
  );

  const firstItems = Array.isArray(firstPage?.data) ? firstPage.data : [];
  const totalPages = Math.max(1, Math.floor(safeNumber(firstPage?.pagination?.totalPages, 1)));

  if (totalPages === 1) {
    return { firstPage, items: firstItems, truncated: false };
  }

  const cappedPages = Math.min(totalPages, MAX_PAGINATION_PAGES);
  const pagePromises = [];
  for (let p = 2; p <= cappedPages; p += 1) {
    pagePromises.push(
      fetchJson(`${basePathWithQuery}${separator}page=${p}&limit=${PAGE_LIMIT}`, headers)
    );
  }

  const restPages = await Promise.all(pagePromises);
  const items = [...firstItems];
  for (const pageRes of restPages) {
    if (Array.isArray(pageRes?.data)) {
      items.push(...pageRes.data);
    }
  }

  return {
    firstPage,
    items,
    truncated: totalPages > MAX_PAGINATION_PAGES,
  };
}

function formatCheckLabel(checkType) {
  return String(checkType || 'CHECK')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildAircraftStatusMessage(aircraft, topCheck) {
  const aircraftStatus = String(aircraft?.status || '').trim().toUpperCase();
  const checkStatus = String(topCheck?.status || 'UNKNOWN').trim().toUpperCase();

  if (aircraftStatus === 'GROUNDED') {
    return topCheck
      ? `${formatCheckLabel(topCheck.checkType)} ${checkStatus.toLowerCase()} — aircraft grounded`
      : 'Aircraft grounded — inspection required';
  }

  if (topCheck) {
    const label = formatCheckLabel(topCheck.checkType);
    const woSuffix = topCheck.workOrderNumber
      ? ` — ${topCheck.workOrderNumber}`
      : ' — schedule a work order';

    if (checkStatus === 'OVERDUE') {
      return `${label} overdue${woSuffix}`;
    }
    if (checkStatus === 'DUE') {
      return `${label} due now${woSuffix}`;
    }
    if (checkStatus === 'IN_PROGRESS') {
      return `${label} in progress${topCheck.workOrderNumber ? ` (${topCheck.workOrderNumber})` : ''}`;
    }

    const daysRemaining = safeNumber(topCheck.daysRemaining, null);
    if (daysRemaining !== null) {
      if (daysRemaining <= 0) return `${label} due today`;
      return `${label} due in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}`;
    }

    const remainingHours = safeNumber(topCheck.remainingHours, null);
    if (remainingHours !== null) {
      return `${label} due in ${Math.max(0, remainingHours).toFixed(1)} hrs`;
    }
  }

  if (aircraftStatus === 'IN_MAINTENANCE') {
    return aircraft?.activeMaintenanceWoNumber
      ? `In maintenance — ${aircraft.activeMaintenanceWoNumber}`
      : 'Currently in maintenance bay';
  }

  return 'All scheduled checks nominal';
}

function getStatusBadge(status) {
  const normalized = String(status || '').trim().toUpperCase();
  if (normalized === 'IN_MAINTENANCE') return 'MX';
  if (normalized === 'GROUNDED') return 'GND';
  if (normalized === 'RETIRED') return 'RET';
  return 'OPS';
}

function getSortPriority(card) {
  if (card.status === 'GROUNDED') return 1;
  if (card.status === 'IN_MAINTENANCE') return 2;
  if (card.alertType === 'OVERDUE') return 3;
  if (card.alertType === 'DUE') return 4;
  return 5;
}

function deriveServiceStatus(results) {
  const okCount = results.filter((r) => r.status === 'fulfilled').length;
  if (okCount === results.length) return 'ONLINE';
  if (okCount > 0) return 'DEGRADED';
  return 'OFFLINE';
}

async function getCommandCenterSnapshot(user) {
  const headers = buildInternalHeaders(user);

  const [metricsRes, aircraftRes, maintenanceRes, workOrdersRes] = await Promise.allSettled([
    fetchJson(`${FLEET_SERVICE_URL}/api/fleet/dashboard/metrics`, headers),
    fetchAllPages(`${FLEET_SERVICE_URL}/api/fleet/aircraft`, headers),
    fetchAllPages(`${FLEET_SERVICE_URL}/api/fleet/maintenance?tab=ACTIVE`, headers),
    fetchJson(`${WO_SERVICE_URL}/api/work-orders?page=1&limit=1`, headers),
  ]);

  const fleetServiceStatus = deriveServiceStatus([metricsRes, aircraftRes, maintenanceRes]);
  const workOrderServiceStatus = deriveServiceStatus([workOrdersRes]);

  if (fleetServiceStatus === 'OFFLINE' && workOrderServiceStatus === 'OFFLINE') {
    const err = new Error('Both Fleet Service and Work Order Service are currently unavailable.');
    err.statusCode = 503;
    throw err;
  }

  const metricsAvailable = metricsRes.status === 'fulfilled';
  const aircraftAvailable = aircraftRes.status === 'fulfilled';
  const maintenanceAvailable = maintenanceRes.status === 'fulfilled';
  const workOrdersAvailable = workOrdersRes.status === 'fulfilled';

  const metrics = metricsAvailable ? metricsRes.value?.data || {} : {};
  const rawAircraft = aircraftAvailable ? aircraftRes.value.items : [];
  const activeChecks = maintenanceAvailable ? maintenanceRes.value.items : [];
  const maintenanceSummary = maintenanceAvailable
    ? maintenanceRes.value.firstPage?.summary || {}
    : {};
  const woSummary = workOrdersAvailable ? workOrdersRes.value?.globalStatusSummary || {} : {};

  const checksByAircraft = new Map();
  for (const check of activeChecks) {
    if (!check?.aircraftId) continue;
    if (!checksByAircraft.has(check.aircraftId)) {
      checksByAircraft.set(check.aircraftId, []);
    }
    checksByAircraft.get(check.aircraftId).push(check);
  }

  const fleetCards = rawAircraft
    .filter((ac) => String(ac?.status || '').toUpperCase() !== 'RETIRED')
    .map((ac) => {
      const normalizedStatus = String(ac?.status || 'ACTIVE').trim().toUpperCase();

      const acChecks = [...(checksByAircraft.get(ac.id) || [])].sort((a, b) => {
        const pA = CHECK_PRIORITY[String(a?.status || '').toUpperCase()] ?? 99;
        const pB = CHECK_PRIORITY[String(b?.status || '').toUpperCase()] ?? 99;
        if (pA !== pB) return pA - pB;

        const rA = safeNumber(a?.remainingHours, Infinity);
        const rB = safeNumber(b?.remainingHours, Infinity);
        return rA - rB;
      });

      const topCheck = acChecks[0] || null;
      const hasOverdue = acChecks.some((c) => String(c?.status || '').toUpperCase() === 'OVERDUE');
      const hasDue = acChecks.some((c) => String(c?.status || '').toUpperCase() === 'DUE');
      const alertType = hasOverdue ? 'OVERDUE' : hasDue ? 'DUE' : null;

      const healthScore = Math.max(0, Math.min(100, Math.round(safeNumber(ac.healthScore, 100))));

      return {
        id: ac.id,
        tailNumber: ac.tailNumber,
        model: ac.model,
        manufacturer: ac.manufacturer,
        baseAirport: ac.baseAirport,
        totalFlightHours: safeNumber(ac.totalFlightHours, 0),
        totalCycles: Math.max(0, Math.floor(safeNumber(ac.totalCycles, 0))),
        status: normalizedStatus,
        badge: getStatusBadge(normalizedStatus),
        healthScore,
        alertType,
        activeWorkOrderNumber:
          ac.activeMaintenanceWoNumber || topCheck?.workOrderNumber || null,
        statusMessage: maintenanceAvailable
          ? buildAircraftStatusMessage({ ...ac, status: normalizedStatus }, topCheck)
          : normalizedStatus === 'IN_MAINTENANCE'
            ? ac.activeMaintenanceWoNumber
              ? `In maintenance — ${ac.activeMaintenanceWoNumber}`
              : 'Currently in maintenance bay'
            : 'Maintenance schedule unavailable',
      };
    });

  fleetCards.sort((a, b) => {
    const pDiff = getSortPriority(a) - getSortPriority(b);
    if (pDiff !== 0) return pDiff;
    return a.healthScore - b.healthScore;
  });

  const fleetDataAvailable = metricsAvailable || aircraftAvailable;

  const totalAircraft = metricsAvailable
    ? Math.max(0, Math.floor(safeNumber(metrics.totalAircraft, 0)))
    : aircraftAvailable
      ? fleetCards.length
      : null;

  const activeAircraft = metricsAvailable
    ? Math.max(0, Math.floor(safeNumber(metrics.activeAircraft, 0)))
    : aircraftAvailable
      ? fleetCards.filter((a) => a.status === 'ACTIVE').length
      : null;

  const groundedAircraft = metricsAvailable
    ? Math.max(0, Math.floor(safeNumber(metrics.groundedAircraft, 0)))
    : aircraftAvailable
      ? fleetCards.filter((a) => a.status === 'GROUNDED').length
      : null;

  const aircraftInMaintenance = metricsAvailable
    ? Math.max(0, Math.floor(safeNumber(metrics.aircraftInMaintenance, 0)))
    : aircraftAvailable
      ? fleetCards.filter((a) => a.status === 'IN_MAINTENANCE').length
      : null;

  const averageHealthScore = metricsAvailable
    ? Math.max(0, Math.min(100, Math.round(safeNumber(metrics.averageFleetHealth, 0))))
    : aircraftAvailable && fleetCards.length > 0
      ? Math.round(fleetCards.reduce((sum, a) => sum + a.healthScore, 0) / fleetCards.length)
      : null;

  const fleetAvailabilityPct =
    !fleetDataAvailable || totalAircraft === null
      ? null
      : totalAircraft > 0
        ? Math.round((activeAircraft / totalAircraft) * 100)
        : 0;

  const overdueCount = maintenanceAvailable
    ? Math.max(0, Math.floor(safeNumber(maintenanceSummary.overdueCount, 0)))
    : null;
  const dueCount = maintenanceAvailable
    ? Math.max(0, Math.floor(safeNumber(maintenanceSummary.dueCount, 0)))
    : null;
  const totalActiveChecks = maintenanceAvailable
    ? Math.max(0, Math.floor(safeNumber(maintenanceSummary.activeCount, activeChecks.length)))
    : null;

  const complianceScorePct = !maintenanceAvailable
    ? null
    : totalActiveChecks > 0
      ? Math.round((Math.max(0, totalActiveChecks - overdueCount) / totalActiveChecks) * 100)
      : 100;

  const openWorkOrders = workOrdersAvailable
    ? Math.max(0, Math.floor(safeNumber(woSummary.assigned, 0))) +
      Math.max(0, Math.floor(safeNumber(woSummary.inProgress, 0))) +
      Math.max(0, Math.floor(safeNumber(woSummary.withQa, 0)))
    : null;

  return {
    generatedAt: new Date().toISOString(),
    serviceStatus: {
      gateway: 'ONLINE',
      fleetService: fleetServiceStatus,
      workOrderService: workOrderServiceStatus,
    },
    warnings: {
      fleetTruncated: aircraftAvailable ? aircraftRes.value.truncated : false,
      maintenanceTruncated: maintenanceAvailable ? maintenanceRes.value.truncated : false,
    },
    kpis: {
      fleetAvailabilityPct,
      activeAircraft,
      totalAircraft,
      aircraftInMaintenance,
      groundedAircraft,
      averageHealthScore,
      complianceScorePct,
      dueOrOverdueCount: maintenanceAvailable ? overdueCount + dueCount : null,
      overdueCount,
      dueCount,
      openWorkOrders,
    },
    fleetStatus: fleetCards,
  };
}

module.exports = {
  getCommandCenterSnapshot,
};