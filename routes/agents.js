"use strict";

const express = require("express");
const { db } = require("../db");

const router = express.Router();

router.get("/", (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 100, 500);

  const rows = db.prepare(`
    SELECT a.*,
      (SELECT json_group_array(json_object(
        'id',           tc.id,
        'tool',         tc.tool,
        'description',  tc.description,
        'raw_detail',   tc.raw_detail,
        'mcp_server',   tc.mcp_server,
        'skill_loaded', tc.skill_loaded,
        'status',       tc.status,
        'timestamp',    tc.started_at,
        'completed_at', tc.completed_at
      ) ORDER BY tc.started_at DESC)
      FROM (SELECT * FROM tool_calls WHERE agent_id = a.id ORDER BY started_at DESC LIMIT 50) tc
      ) AS tool_calls_json
    FROM agents a
    ORDER BY a.updated_at DESC
    LIMIT ?
  `).all(limit);

  const agents = rows.map((row) => {
    let toolCalls = [];
    try {
      const parsed = JSON.parse(row.tool_calls_json || "[]");
      toolCalls = parsed.map((tc) => ({
        ...tc,
        skill_loaded: tc.skill_loaded === 1 || tc.skill_loaded === true,
      }));
    } catch {}

    const mcpServers = [...new Set(toolCalls.map((tc) => tc.mcp_server).filter(Boolean))];

    return {
      id: row.id,
      session_id: row.session_id,
      type: row.type,
      parent_agent_id: row.parent_agent_id,
      name: row.name,
      subagent_type: row.subagent_type,
      task: row.task,
      status: row.status,
      input_tokens: row.input_tokens,
      output_tokens: row.output_tokens,
      baseline_input: row.baseline_input,
      baseline_output: row.baseline_output,
      started_at: row.started_at,
      ended_at: row.ended_at,
      updated_at: row.updated_at,
      tool_calls: toolCalls,
      mcp_servers: mcpServers,
    };
  });

  res.json({ agents });
});

module.exports = router;
