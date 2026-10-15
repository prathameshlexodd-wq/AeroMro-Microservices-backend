const express = require('express');

const router = express.Router();

router.get("/health", (req, res) => {
    res.status(200).json({
        service: "api-gateway",
        status: "ok",
        message: "AeroMRO API Gateway is running"
    });
});

module.exports = router;