const authService = require('../services/auth.service');
const prisma = require('../config/prisma');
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

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Login successful.',
      ...result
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
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: 'refreshToken is required in request body.'
      });
    }

    const result = await authService.refreshAccessToken({ refreshToken });

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Access token refreshed successfully.',
      ...result
    });
  } catch (error) {
    if (error.statusCode === 401) {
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
    const refreshToken = req.body?.refreshToken;
    const result = await authService.logoutUser({ refreshToken });

    return res.status(200).json({
      status: 'SUCCESS',
      message: 'Logged out successfully.',
      ...result
    });
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({
        status: 'VALIDATION_ERROR',
        message: error.message
      });
    }
    if (error.statusCode === 401) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: error.message
      });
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