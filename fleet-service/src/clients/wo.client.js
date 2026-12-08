const axios = require('axios');

const WORK_ORDERS_SERVICE_URL = process.env.WORK_ORDERS_SERVICE_URL || 'http://localhost:5002';
const DEFAULT_TIMEOUT_MS = 5000;
const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER'];
const NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH'
]);

const MAX_RETRIES = 2; // Max 2 retries = total 3 attempts
const BASE_RETRY_DELAY_MS = 300; // 300ms -> 600ms (+ jitter)
const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStatusCode(error) {
  return error?.statusCode ?? error?.response?.status ?? null;
}

function isRetryableError(error) {
  if (!error || error.isConfigError) return false;

  const statusCode = getStatusCode(error);
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return false; // Never retry 4xx
  }

  if (RETRYABLE_STATUS_CODES.has(statusCode) || error.isTimeout) {
    return true;
  }

  const causeCode = error.cause?.code || error.code;
  return Boolean(
    causeCode &&
    (causeCode === 'ECONNABORTED' || causeCode === 'ETIMEDOUT' || NETWORK_ERROR_CODES.has(causeCode))
  );
}

async function executeWithRetry(operationName, requestFn) {
  let attempt = 0;
  while (true) {
    try {
      return await requestFn();
    } catch (error) {
      if (attempt >= MAX_RETRIES || !isRetryableError(error)) {
        throw error;
      }
      attempt += 1;
      const jitterMs = Math.floor(Math.random() * 100);
      const delayMs = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1) + jitterMs;
      console.warn(
        `🔁 [Fleet -> WO Retry ${attempt}/${MAX_RETRIES}] ${operationName} failed (${getStatusCode(error) || error.message}). Retrying in ${delayMs}ms...`
      );
      await sleep(delayMs);
    }
  }
}

function getExpectedOrigin(baseUrl) {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return null;
  }
}

const EXPECTED_WO_ORIGIN = getExpectedOrigin(WORK_ORDERS_SERVICE_URL);

function extractSafeErrorMessage(error) {
  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return 'Work Order Service request timed out';
  }
  if (!error?.response) {
    return 'Work Order Service is currently unavailable';
  }
  return 'Work Order Service request failed';
}

const woClient = axios.create({
  baseURL: WORK_ORDERS_SERVICE_URL,
  timeout: DEFAULT_TIMEOUT_MS,
  maxRedirects: 0,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request Interceptor: Trusted Origin + Anti-baseURL-Override + No Redirects + Fail-Closed Secret
woClient.interceptors.request.use(
  (config) => {
    const requestBaseURL = config.baseURL || WORK_ORDERS_SERVICE_URL;
    const requestBaseOrigin = getExpectedOrigin(requestBaseURL);

    if (!EXPECTED_WO_ORIGIN || requestBaseOrigin !== EXPECTED_WO_ORIGIN) {
      const err = new Error('SECURITY_ERROR: Invalid Work Order Service base URL.');
      err.isConfigError = true;
      err.statusCode = 500;
      return Promise.reject(err);
    }

    try {
      const targetUrl = new URL(config.url || '', requestBaseURL);
      if (targetUrl.origin !== EXPECTED_WO_ORIGIN) {
        const err = new Error('SECURITY_ERROR: Off-origin request blocked.');
        err.isConfigError = true;
        err.statusCode = 500;
        return Promise.reject(err);
      }
    } catch {
      const err = new Error('CONFIG_ERROR: Invalid target request URL.');
      err.isConfigError = true;
      err.statusCode = 500;
      return Promise.reject(err);
    }

    const internalSecret = process.env.WO_INTERNAL_SECRET || process.env.INTERNAL_SERVICE_SECRET;
    if (typeof internalSecret !== 'string' || !internalSecret.trim()) {
      const err = new Error('CONFIG_ERROR: Internal service secret is missing in fleet-service.');
      err.isConfigError = true;
      err.statusCode = 500;
      return Promise.reject(err);
    }

    config.maxRedirects = 0;
    config.headers['x-internal-secret'] = internalSecret.trim();
    config.headers['x-caller-service'] = 'fleet-service';
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Generic Client-Safe Errors + Preserved Cause
woClient.interceptors.response.use(
  (response) => {
    const method = (response.config.method || 'GET').toUpperCase();
    console.log(`🔗 [Fleet -> WO] ${method} ${response.config.url} (${response.status})`);
    return response;
  },
  (error) => {
    if (error?.isConfigError) {
      console.error(`❌ [Fleet -> WO] Config/Security Error: ${error.message}`);
      return Promise.reject(error);
    }

    const method = (error.config?.method || 'GET').toUpperCase();
    const url = error.config?.url || 'unknown';
    const isTimeout = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT';
    const isNetworkError = Boolean(error.code && NETWORK_ERROR_CODES.has(error.code));

    let status = 500;
    if (error.response?.status) {
      status = error.response.status;
    } else if (isTimeout) {
      status = 504;
    } else if (isNetworkError) {
      status = 503;
    }

    const safeMessage = extractSafeErrorMessage(error);
    console.error(`❌ [Fleet -> WO] ${method} ${url} failed (${status}, code=${error.code || 'HTTP'})`);

    const normalizedError = new Error(safeMessage, { cause: error });
    normalizedError.statusCode = status;
    normalizedError.service = 'wo-service';
    normalizedError.isTimeout = isTimeout;
    return Promise.reject(normalizedError);
  }
);

/**
 * Explicit System-to-Service Headers (Trusted internal machine calls only)
 */
function buildSystemHeaders() {
  return {
    'x-user-id': 'system-fleet-service',
    'x-user-role': 'SYSTEM'
  };
}

/**
 * Forward Gateway-authenticated user context (Strictly excludes SYSTEM role)
 */
function buildUserHeaders(userContext) {
  if (!userContext || typeof userContext !== 'object') {
    throw new Error('AUTH_ERROR: Valid userContext is required.');
  }
  if (userContext.isGatewayAuthenticated !== true) {
    throw new Error('AUTH_ERROR: User is not gateway authenticated.');
  }

  const userId = userContext.id ?? userContext.userId;
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('AUTH_ERROR: Valid userContext.id is required.');
  }
  if (typeof userContext.role !== 'string' || !userContext.role.trim()) {
    throw new Error('AUTH_ERROR: Valid userContext.role is required.');
  }

  const normalizedRole = userContext.role.trim().toUpperCase();
  if (!ALLOWED_ROLES.includes(normalizedRole)) {
    throw new Error(`AUTH_ERROR: Unsupported role '${normalizedRole}'.`);
  }

  return {
    'x-user-id': userId.trim(),
    'x-user-role': normalizedRole
  };
}

async function pingWoHealth() {
  return executeWithRetry('GET /health', async () => {
    const response = await woClient.get('/health');
    return response.data;
  });
}

/**
 * DAY 42 + DAY 45: Trigger Work Order Auto-Generation with bounded retry
 */
async function autoGenerateWorkOrder({
  aircraftId,
  aircraftTail,
  checkType,
  priority,
  title,
  description
}) {
  return executeWithRetry(`POST /api/work-orders/auto-generate (${aircraftTail})`, async () => {
    const response = await woClient.post(
      '/api/work-orders/auto-generate',
      {
        aircraftId,
        aircraftTail,
        checkType,
        priority,
        title,
        description
      },
      {
        headers: buildSystemHeaders()
      }
    );
    return response.data;
  });
}

module.exports = {
  woClient,
  buildSystemHeaders,
  buildUserHeaders,
  pingWoHealth,
  autoGenerateWorkOrder,
  getStatusCode,
  isRetryableError
};