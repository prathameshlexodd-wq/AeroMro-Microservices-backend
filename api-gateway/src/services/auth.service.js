const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const crypto = require('crypto');

/**
 * Helper: Secrets & Expiries
 */
const getJwtSecret = () => process.env.JWT_SECRET;
const getRefreshSecret = () =>
  process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET ? `${process.env.JWT_SECRET}_refresh` : null);

const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m'; // 15 minutes access token
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d'; // 7 days refresh token
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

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
      type: 'REFRESH',
      jti: crypto.randomUUID()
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

async function refreshAccessToken({ refreshToken }) {
  if (!refreshToken || typeof refreshToken !== 'string' || !refreshToken.trim()) {
    const error = new Error('Refresh token is required.');
    error.statusCode = 400;
    throw error;
  }

  const trimmedToken = refreshToken.trim();
  const refreshSecret = getRefreshSecret();
  const jwtSecret = getJwtSecret();

  if (!refreshSecret || !jwtSecret) {
    const error = new Error('JWT secrets are not configured.');
    error.statusCode = 500;
    throw error;
  }

  // 1. Verify signature & expiry
  let decoded;
  try {
    decoded = jwt.verify(trimmedToken, refreshSecret);
  } catch (err) {
    const error = new Error(
      err.name === 'TokenExpiredError'
        ? 'Refresh token expired. Please login again.'
        : 'Invalid refresh token.'
    );
    error.statusCode = 401;
    throw error;
  }

  if (decoded.type !== 'REFRESH' || typeof decoded.userId !== 'string' || !decoded.userId.trim()) {
    const error = new Error('Invalid token type provided.');
    error.statusCode = 401;
    throw error;
  }

  // 2. Compute hash BEFORE DB usage
  const incomingHash = hashToken(trimmedToken);
  const oldExpiresAt = Number.isInteger(decoded.exp)
    ? new Date(decoded.exp * 1000)
    : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  // 3. Atomic transaction: check revoked + claim old token (UNIQUE constraint stops concurrent replay)
  const user = await prisma.$transaction(async (tx) => {
    const existingRevoked = await tx.revokedRefreshToken.findUnique({
      where: { tokenHash: incomingHash }
    });

    if (existingRevoked) {
      const error = new Error('Refresh token has been revoked. Please login again.');
      error.statusCode = 401;
      throw error;
    }

    const foundUser = await tx.user.findUnique({
      where: { id: decoded.userId }
    });

    if (!foundUser) {
      const error = new Error('User no longer exists. Access revoked.');
      error.statusCode = 401;
      throw error;
    }

    try {
      await tx.revokedRefreshToken.create({
        data: {
          tokenHash: incomingHash,
          userId: foundUser.id,
          expiresAt: oldExpiresAt
        }
      });
    } catch (dbErr) {
      if (dbErr?.code === 'P2002') {
        const error = new Error('Refresh token has already been used or revoked.');
        error.statusCode = 401;
        throw error;
      }
      throw dbErr;
    }

    return foundUser;
  });

  // 4. Issue brand new Access Token + unique rotated Refresh Token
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

  const newRefreshToken = jwt.sign(
    {
      userId: user.id,
      type: 'REFRESH',
      jti: crypto.randomUUID()
    },
    refreshSecret,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN, algorithm: 'HS256' }
  );

  return {
    token: newAccessToken,
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
     user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    },
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_EXPIRES_IN
  };
}

/**
 * Logout user: Strictly verify signature/type/userId/exp (allowing expired tokens),
 * hash token, and idempotently revoke it in DB.
 */
async function logoutUser({ refreshToken }) {
  if (refreshToken === undefined || refreshToken === null || refreshToken === '') {
    return { loggedOut: true, tokenRevoked: false };
  }

  if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
    const error = new Error('Invalid refresh token format.');
    error.statusCode = 400;
    throw error;
  }

  const refreshSecret = getRefreshSecret();
  if (!refreshSecret) {
    const error = new Error('JWT refresh secret is not configured.');
    error.statusCode = 500;
    throw error;
  }

  const trimmedToken = refreshToken.trim();
  let decoded;
  try {
    decoded = jwt.verify(trimmedToken, refreshSecret, { ignoreExpiration: true });
  } catch {
    const error = new Error('Invalid refresh token.');
    error.statusCode = 401;
    throw error;
  }

  if (
    !decoded ||
    decoded.type !== 'REFRESH' ||
    typeof decoded.userId !== 'string' ||
    !decoded.userId.trim() ||
    !Number.isInteger(decoded.exp)
  ) {
    const error = new Error('Invalid refresh token claims.');
    error.statusCode = 401;
    throw error;
  }

  const tokenHash = hashToken(trimmedToken);
  const expiresAt = new Date(decoded.exp * 1000);

  await prisma.revokedRefreshToken.upsert({
    where: { tokenHash },
    update: {},
    create: {
      tokenHash,
      userId: decoded.userId.trim(),
      expiresAt
    }
  });

  return { loggedOut: true, tokenRevoked: true };
}

module.exports = {
  registerUser,
  loginUser,
  refreshAccessToken,
  logoutUser
};