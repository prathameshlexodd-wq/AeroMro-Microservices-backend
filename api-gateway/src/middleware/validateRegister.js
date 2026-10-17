const validator = require('validator');

/**
 * Middleware: Validate User Registration Input
 * Checks:
 * 1. Valid Email format
 * 2. Strong Password (min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char)
 * 3. Allowed Role (ADMIN, MANAGER, TECHNICIAN, QA_OFFICER)
 * 4. Full Name required
 */
const validateRegister = (req, res, next) => {
  const { email, password, fullName, role } = req.body;
  const errors = [];

  // 1. Full Name Validation
  if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
    errors.push('Full name is required and must be at least 2 characters long.');
  }

  // 2. Email Validation
  if (!email || !validator.isEmail(email)) {
    errors.push('A valid email address is required.');
  }

  // 3. Password Validation (Aviation Security Standard)
  if (!password) {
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

  // 4. Allowed Roles Validation
  const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'TECHNICIAN', 'QA_OFFICER'];
  if (!role || !ALLOWED_ROLES.includes(role.toUpperCase())) {
    errors.push(
      `Invalid role '${role}'. Allowed roles are: ${ALLOWED_ROLES.join(', ')}`
    );
  }

  // Agar koi bhi validation error hai toh 400 Bad Request return karo
  if (errors.length > 0) {
    return res.status(400).json({
      status: 'VALIDATION_FAILED',
      errors: errors
    });
  }

  // Normalize inputs (clean email and uppercase role)
  req.body.email = email.trim().toLowerCase();
  req.body.role = role.toUpperCase();
  req.body.fullName = fullName.trim();

  // Sab theek hai, agle controller/handler par jao
  next();
};

module.exports = { validateRegister };