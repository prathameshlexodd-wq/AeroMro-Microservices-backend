
// const express = require("express");
// const bcrypt = require("bcrypt");
// const jwt = require("jsonwebtoken");
// const prisma = require("../config/prisma");

// const router = express.Router();

// // POST /api/auth/register
// router.post("/register", async (req, res) => {
//   try {
//     const { name, email, password } = req.body;

//     if (
//       typeof name !== "string" ||
//       typeof email !== "string" ||
//       typeof password !== "string" ||
//       !name.trim() ||
//       !email.trim() ||
//       !password
//     ) {
//       return res.status(400).json({
//         message: "Name, email, and password are required",
//       });
//     }

//     if (password.length < 8) {
//       return res.status(400).json({
//         message: "Password must be at least 8 characters long",
//       });
//     }

//     const normalizedEmail = email.trim().toLowerCase();

//     const existingUser = await prisma.user.findUnique({
//       where: { email: normalizedEmail },
//     });

//     if (existingUser) {
//       return res.status(409).json({
//         message: "An account with this email already exists",
//       });
//     }

//     const passwordHash = await bcrypt.hash(password, 12);

//     const user = await prisma.user.create({
//       data: {
//         name: name.trim(),
//         email: normalizedEmail,
//         passwordHash,
//       },
//       select: {
//         id: true,
//         name: true,
//         email: true,
//         role: true,
//         createdAt: true,
//       },
//     });

//     return res.status(201).json({
//       message: "User registered successfully",
//       user,
//     });
//   } catch (error) {
//     if (error.code === "P2002") {
//       return res.status(409).json({
//         message: "An account with this email already exists",
//       });
//     }

//     console.error("Registration error:", error);

//     return res.status(500).json({
//       message: "Internal server error",
//     });
//   }
// });

// // POST /api/auth/login
// router.post("/login", async (req, res) => {
//   try {
//     const { email, password } = req.body;

//     if (
//       typeof email !== "string" ||
//       typeof password !== "string" ||
//       !email.trim() ||
//       !password
//     ) {
//       return res.status(400).json({
//         message: "Email and password are required",
//       });
//     }

//     const normalizedEmail = email.trim().toLowerCase();

//     const user = await prisma.user.findUnique({
//       where: { email: normalizedEmail },
//     });

//     // Use the same response for an unknown email and a wrong password.
//     if (!user) {
//       return res.status(401).json({
//         message: "Invalid email or password",
//       });
//     }

//     const passwordMatches = await bcrypt.compare(
//       password,
//       user.passwordHash
//     );

//     if (!passwordMatches) {
//       return res.status(401).json({
//         message: "Invalid email or password",
//       });
//     }

//     if (!process.env.JWT_SECRET) {
//       console.error("JWT_SECRET is not configured");

//       return res.status(500).json({
//         message: "Internal server error",
//       });
//     }

//     const token = jwt.sign(
//       {
//         userId: user.id,
//         email: user.email,
//         role: user.role,
//       },
//       process.env.JWT_SECRET,
//       {
//         expiresIn: process.env.JWT_EXPIRES_IN || "1h",
//         algorithm: "HS256",
//       }
//     );

//     return res.status(200).json({
//       message: "Login successful",
//       token,
//       tokenType: "Bearer",
//       expiresIn: process.env.JWT_EXPIRES_IN || "1h",
//       user: {
//         id: user.id,
//         name: user.name,
//         email: user.email,
//         role: user.role,
//       },
//     });
//   } catch (error) {
//     console.error("Login error:", error);

//     return res.status(500).json({
//       message: "Internal server error",
//     });
//   }
// });

// module.exports = router;
const express = require('express');
const authController = require('../controllers/auth.controller');
const { validateRegister } = require('../middleware/validateRegister');
const { loginLimiter, registerLimiter } = require('../middleware/rateLimiter');


const router = express.Router();

// ============================================
// AUTHENTICATION ROUTES (MVC + Refresh Token)
// ============================================

// POST /api/auth/register
router.post('/register',registerLimiter, validateRegister, authController.register);

// POST /api/auth/login
router.post('/login', loginLimiter, authController.login);

// POST /api/auth/refresh 
router.post('/refresh', authController.refreshToken);

// POST /api/auth/logout
router.post('/logout', authController.logout);

router.get('/technicians', authController.getTechnicians);

// Inter-service & Admin user lookup
router.get("/users/:id", authController.getUserById);


module.exports = router;