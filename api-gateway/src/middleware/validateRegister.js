const validator = require('validator');

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER'];

/**
 * Middleware: Validate User Registration Input
 */
const validateRegister = (req, res, next) => {
  const { email, password, fullName, name, role } = req.body;
  const errors = [];

  const displayName = fullName || name;

  // 1. Name Validation
  if (!displayName || typeof displayName !== 'string' || displayName.trim().length < 2) {
    errors.push('Name is required and must be at least 2 characters long.');
  }

  // 2. Email Validation
  if (!email || typeof email !== 'string' || !validator.isEmail(email.trim())) {
    errors.push('A valid email address is required.');
  }

  // 3. Password Validation (min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char)
  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
  } else {
    const isStrong = validator.isStrongPassword(password, {
      minLength: 8,
      minLowercase: 1,
      minUppercase: 1,
      minNumbers: 1,
      minSymbols: 1,
    });

    if (!isStrong) {
      errors.push(
        'Password must be at least 8 characters long and contain at least 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special symbol.'
      );
    }
  }

  // 4. Role Validation (If provided, must match Database Enum)
  if (role) {
    if (typeof role !== 'string' || !ALLOWED_ROLES.includes(role.toUpperCase())) {
      errors.push(
        `Invalid role '${role}'. Allowed roles are: ${ALLOWED_ROLES.join(', ')}`
      );
    }
  }

  // Agar koi validation error hai toh yahin rok do (400 Bad Request)
  if (errors.length > 0) {
    return res.status(400).json({
      status: 'VALIDATION_FAILED',
      errors: errors
    });
  }

  // Normalize inputs
  req.body.name = displayName.trim();
  req.body.email = email.trim().toLowerCase();
  req.body.role ='TECHNICIAN';

  next();
};

module.exports = { validateRegister };