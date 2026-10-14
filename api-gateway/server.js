const express = require('express');

const app = express();

const PORT = 5000;

app.use(express.json());

app.get("/health", (req, res) => {
  res.status(200).json({
    service: "api-gateway",
    status: "ok",
    message: "AeroMRO API Gateway is running"
  });
});

app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});