const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();
const prisma = require('./prisma'); // Importing the Prisma clientc

const app = express();
const PORT = process.env.PORT || 5002;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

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

app.get('/', (req, res) => {
  res.send('🔧 Work Order Service API is running...');
});

// Start server
app.listen(PORT, () => {
  console.log(`🔧 [Work Order Service] running live on http://localhost:${PORT}`);
});