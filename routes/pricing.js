"use strict";

const express = require("express");
const router = express.Router();

// Stub — Skai uses this only to show estimated daily cost in the completed strip.
// Returns zero cost for all days. Implement real pricing logic if needed later.
router.get("/cost", (_req, res) => {
  res.json({ total_cost: 0, breakdown: [], daily_costs: [] });
});

module.exports = router;
