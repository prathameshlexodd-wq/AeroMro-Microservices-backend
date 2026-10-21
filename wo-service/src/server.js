const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();

const prisma = require('./prisma'); // Importing the Prisma clientc
const { authContext, requireRole } = require('./middleware/authContext'); 

const app = express();
const PORT = process.env.PORT || 5002;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));
app.use(authContext); // Global auth context reader

// Health check route
// app.get('/health', (req, res) => {
//   res.status(200).json({
//     service: 'Work Order & QA Service',
//     status: 'ONLINE',
//     port: PORT,
//     database: 'workorder_db',
//     timestamp: new Date().toISOString()
//   });
// });


app.get('/health', async (req, res) => {
  try {
    // Database ko ping karke check karte hain
    await prisma.$queryRaw`SELECT 1`;
    
    res.status(200).json({
      service: 'Work Order & QA Service',
      status: 'ONLINE',
      port: PORT,
      database: 'workorder_db (CONNECTED ✅)',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      service: 'Work Order & QA Service',
      status: 'DATABASE_ERROR ❌',
      error: error.message
    });
  }
});

// Test route to verify user context from Gateway
app.get('/api/work-orders/debug/whoami', (req, res) => {
  res.status(200).json({
    message: 'User Context Received from Gateway',
    user: req.user || 'Anonymous (No headers received)'
  });
});
// Test route: Protected for QA Officer only
app.get('/api/work-orders/debug/qa-only', requireRole(['QA_OFFICER', 'ADMIN']), (req, res) => {
  res.status(200).json({
    message: 'Welcome QA Inspector, access granted!',
    user: req.user
  });
});

// Test route: Reads identity headers passed from Gateway
app.get('/api/work-orders/debug/whoami', (req, res) => {
  res.status(200).json({
    message: 'User Context Received from Gateway',
    user: req.user || 'Anonymous (No headers received)'
  });
});


app.get('/', (req, res) => {
  res.send('🔧 Work Order Service API is running...');
});

// Start server
app.listen(PORT, () => {
  console.log(`🔧 [Work Order Service] running live on http://localhost:${PORT}`);
});