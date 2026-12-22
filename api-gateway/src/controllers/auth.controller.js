const authService = require('../services/auth.service');
const prisma = require('../config/prisma');

const REFRESH_COOKIE_NAME = 'aeromro_refresh_token';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function setRefreshCookie(res, token) {
  if (typeof token === 'string' && token.trim()) {
    res.cookie(REFRESH_COOKIE_NAME, token.trim(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/auth',
      maxAge: REFRESH_COOKIE_MAX_AGE_MS
    });
  }
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/auth'
  });
}



/**
 * ============================================================================
 * AeroMRO API Gateway - Auth Controller
 * ============================================================================
 */

/**
 * POST /api/auth/register
 */
async function register(req, res) {
  try {
    const { name, fullName, email, password, role } = req.body;
    const displayName = fullName || name;

    if (!displayName || !email || !password) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Name, email, and password are required.'
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Password must be at least 8 characters long.'
      });
    }

    const user = await authService.registerUser({
      name: displayName,
      email,
      password,
      role
    });

    return res.status(201).json({
      status: 'SUCCESS',
      message: 'User registered successfully.',
      user
    });
  } catch (error) {
    if (error.statusCode === 409 || error.code === 'P2002') {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'An account with this email already exists.'
      });
    }

    console.error('[Auth Controller - Register Error]:', error);
    return res.status(error.statusCode || 500).json({
      status: 'ERROR',
      message: error.message || 'Internal server error during registration.'
    });
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'Email and password are required.'
      });
    }

    const result = await authService.loginUser({ email, password });

   // refreshToken ab HttpOnly cookie me jayega, JSON body me nahi
    setRefreshCookie(res, result.refreshToken);
        const { refreshToken: _omitRefresh, ...safeResult } = result;

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Login successful.',
      ...safeResult
    });
  } catch (error) {
    if (error.statusCode === 401) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: error.message
      });
    }

    console.error('[Auth Controller - Login Error]:', error);
    return res.status(error.statusCode || 500).json({
      status: 'ERROR',
      message: error.message || 'Internal server error during login.'
    });
  }
}

/**
 * POST /api/auth/refresh
 */
async function refreshToken(req, res) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const incomingRefreshToken = cookies[REFRESH_COOKIE_NAME] || req.body?.refreshToken;

    if (!incomingRefreshToken) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Refresh token cookie is missing.'
      });
    }

    const result = await authService.refreshAccessToken({ refreshToken: incomingRefreshToken });
    setRefreshCookie(res, result.refreshToken);

    const { refreshToken: _omitRefresh, ...safeResult } = result;
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Access token refreshed successfully.',
      ...safeResult
    });
  } catch (error) {
    if (error.statusCode === 401) {
      clearRefreshCookie(res);
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: error.message
      });
    }
    console.error('[Auth Controller - Refresh Error]:', error);
    return res.status(error.statusCode || 500).json({
      status: 'ERROR',
      message: error.message || 'Internal server error during token refresh.'
    });
  }
}

/**
 * POST /api/auth/logout
 */
async function logout(req, res) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const incomingRefreshToken = cookies[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    let result = {};
    if (incomingRefreshToken) {
      result = await authService.logoutUser({ refreshToken: incomingRefreshToken });
    }
    clearRefreshCookie(res);
    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Logged out successfully.',
      ...result
    });
  } catch (error) {
    clearRefreshCookie(res);
    if (error.statusCode === 400) {
      return res.status(400).json({ status: 'VALIDATION_ERROR', message: error.message });
    }
    if (error.statusCode === 401) {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: error.message });
    }
    console.error('[Auth Controller - Logout Error]:', error);
    return res.status(error.statusCode || 500).json({
      status: 'ERROR',
      message: error.message || 'Failed to process logout.'
    });
  }
}

  


// Inter-service User Lookup by ID
async function getUserById(req, res, next) {
  try {
    const { id } = req.params;
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true
      }
    });

    if (!user) {
      return res.status(404).json({
        status: "NOT_FOUND",
        error: `User with ID '${id}' not found`
      });
    }

    return res.status(200).json({
      status: "SUCCESS",
      data: user
    });
  } catch (error) {
    console.error("❌ [AuthController.getUserById] Error:", error.message);
    next(error);
  }
}

// DAY 30: Get all qualified technicians for workload routing
async function getTechnicians(req, res, next) {
  try {
    const technicians = await prisma.user.findMany({
      where: { role: 'TECHNICIAN' },
      select: {
        id: true,
        name: true,
        email: true,
        role: true
      },
      orderBy: { name: 'asc' }
    });

    return res.status(200).json({
      status: "SUCCESS",
      count: technicians.length,
      data: technicians
    });
  } catch (error) {
    console.error(" [AuthController.getTechnicians] Error:", error.message);
    next(error);
  }
}

module.exports = {
  register,
  login,
  refreshToken,
  getTechnicians,
  getUserById,
  logout
};