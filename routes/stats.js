"use strict";

const express = require("express");
const { db } = require("../db");
const ws = require("../ws");

const router = express.Router();

router.get("/", (req, res) => {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const base = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sessions) AS total_sessions,
      (SELECT COUNT(*) FROM sessions WHERE status = 'active') AS active_sessions,
      (SELECT COUNT(*) FROM agents WHERE status = 'working') AS active_agents,
      (SELECT COUNT(*) FROM agents) AS total_agents
  `).get();

  // Today's tokens via daily snapshot deltas
  const todayRow = db.prepare(`
    SELECT
      SUM((a.input_tokens + a.baseline_input) - dts.input_snap)   AS today_input,
      SUM((a.output_tokens + a.baseline_output) - dts.output_snap) AS today_output
    FROM daily_token_snapshots dts
    INNER JOIN agents a ON a.session_id = dts.session_id AND a.type = 'main'
    WHERE dts.date = ?
  `).get(today);

  // Active session effective tokens.
  // Primary: session marked active. Fallback: most-recently-updated main agent
  // regardless of session status — covers the gap between Stop and the next
  // PreToolUse (where reactivateSession hasn't fired yet).
  let activeAgent = db.prepare(`
    SELECT a.id, a.session_id, a.input_tokens, a.output_tokens, a.baseline_input, a.baseline_output
    FROM agents a
    INNER JOIN sessions s ON s.id = a.session_id
    WHERE s.status = 'active' AND a.type = 'main'
    ORDER BY a.updated_at DESC
    LIMIT 1
  `).get();
  if (!activeAgent) {
    activeAgent = db.prepare(`
      SELECT id, session_id, input_tokens, output_tokens, baseline_input, baseline_output
      FROM agents WHERE type = 'main'
      ORDER BY updated_at DESC LIMIT 1
    `).get();
  }

  res.json({
    total_sessions: base.total_sessions,
    active_sessions: base.active_sessions,
    active_agents: base.active_agents,
    total_agents: base.total_agents,
    total_events: 0,
    events_today: 0,
    ws_connections: ws.connectionCount(),
    agents_by_status: {},
    sessions_by_status: {},
    active_session_id: activeAgent?.session_id ?? null,
    active_session_effective_input: activeAgent
      ? activeAgent.input_tokens + activeAgent.baseline_input
      : undefined,
    active_session_effective_output: activeAgent
      ? activeAgent.output_tokens + activeAgent.baseline_output
      : undefined,
    active_session_raw_input: activeAgent?.input_tokens ?? undefined,
    today_input: todayRow?.today_input ?? undefined,
    today_output: todayRow?.today_output ?? undefined,
  });
});

module.exports = router;
