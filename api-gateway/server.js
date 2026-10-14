const express = require('express');

const healthRoutes = require('./src/routes/health.routes');

const app = express();

const PORT = 5000;

app.use(express.json());

app.use('/', healthRoutes);

app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});

