const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');

/**
 * Helper: Secrets & Expiries
 */
const getJwtSecret = () => process.env.JWT_SECRET;
const getRefreshSecret = () =>
  process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET ? `${process.env.JWT_SECRET}_refresh` : null);

const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m'; // 15 minutes access token
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d'; // 7 days refresh token

/**
 * Register a new user
 */
async function registerUser({ name, email, password, role }) {
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail }
  });

  if (existingUser) {
    const error = new Error('An account with this email already exists.');
    error.statusCode = 409;
    throw error;
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: role ? role.toUpperCase() : 'TECHNICIAN'
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true
    }
  });

  return user;
}

/**
 * Login user: Generates Access Token + Refresh Token
 */
async function loginUser({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail }
  });

  if (!user) {
    const error = new Error('Invalid email or password.');
    error.statusCode = 401;
    throw error;
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    const error = new Error('Invalid email or password.');
    error.statusCode = 401;
    throw error;
  }

  const jwtSecret = getJwtSecret();
  const refreshSecret = getRefreshSecret();

  if (!jwtSecret || !refreshSecret) {
    const error = new Error('JWT secrets are not configured on the Gateway.');
    error.statusCode = 500;
    throw error;
  }

  // 1. Generate Short-lived Access Token
  const accessToken = jwt.sign(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
      type: 'ACCESS'
    },
    jwtSecret,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN, algorithm: 'HS256' }
  );

  // 2. Generate Long-lived Refresh Token
  const refreshToken = jwt.sign(
    {
      userId: user.id,
      type: 'REFRESH'
    },
    refreshSecret,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN, algorithm: 'HS256' }
  );

  return {
    token: accessToken,
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    }
  };
}

/**
 * Refresh Access Token using valid Refresh Token
 */
async function refreshAccessToken({ refreshToken }) {
  if (!refreshToken) {
    const error = new Error('Refresh token is required.');
    error.statusCode = 400;
    throw error;
  }

  const refreshSecret = getRefreshSecret();
  const jwtSecret = getJwtSecret();

  if (!refreshSecret || !jwtSecret) {
    const error = new Error('JWT secrets are not configured.');
    error.statusCode = 500;
    throw error;
  }

  // 1. Verify Refresh Token
  let decoded;
  try {
    decoded = jwt.verify(refreshToken, refreshSecret);
  } catch (err) {
    const error = new Error(
      err.name === 'TokenExpiredError'
        ? 'Refresh token expired. Please login again.'
        : 'Invalid refresh token.'
    );
    error.statusCode = 401;
    throw error;
  }

  // Guard: Ensure this is indeed a refresh token
  if (decoded.type !== 'REFRESH' || !decoded.userId) {
    const error = new Error('Invalid token type provided.');
    error.statusCode = 401;
    throw error;
  }

  // 2. Fetch fresh user details from database (checks if user still exists/active)
  const user = await prisma.user.findUnique({
    where: { id: decoded.userId }
  });

  if (!user) {
    const error = new Error('User no longer exists. Access revoked.');
    error.statusCode = 401;
    throw error;
  }

  // 3. Issue brand new Access Token
  const newAccessToken = jwt.sign(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
      type: 'ACCESS'
    },
    jwtSecret,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN, algorithm: 'HS256' }
  );

  // 4. Issue rotated Refresh Token (Best Security Practice)
  const newRefreshToken = jwt.sign(
    {
      userId: user.id,
      type: 'REFRESH'
    },
    refreshSecret,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN, algorithm: 'HS256' }
  );

  return {
    token: newAccessToken,
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_EXPIRES_IN
  };
}

module.exports = {
  registerUser,
  loginUser,
  refreshAccessToken
};