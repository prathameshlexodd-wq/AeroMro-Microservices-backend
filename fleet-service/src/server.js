const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5001;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// Health check route
app.get('/health', (req, res) => {
  res.status(200).json({
    service: 'Fleet & Flight Operations Service',
    status: 'ONLINE',
    port: PORT,
    database: 'fleet_db',
    timestamp: new Date().toISOString()
  });
});

 // Day 9: Test route for API Gateway integration
app.get('/test-ping', (req, res) => {
  res.status(200).json({
    service: 'Fleet Service',
    status: 'SUCCESS',
    message: 'Fleet Service test route reached successfully!',
    user: {
      userId: req.headers['x-user-id'] || null,
      role: req.headers['x-user-role'] || null
    },
    timestamp: new Date().toISOString()
  });
});

app.get('/', (req, res) => {
  res.send('✈️ Fleet Service API is running...');
});

// Start server
app.listen(PORT, () => {
  console.log(`✈️ [Fleet Service] running live on http://localhost:${PORT}`);
});