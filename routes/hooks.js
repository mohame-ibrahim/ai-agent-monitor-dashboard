"use strict";

// Hook receiver for Claude Code hook events.
//
// Claude Code hook payload arrives via stdin of the hook command, as JSON.
// The root object always has:
//   hook_event_name  — the event type string
//   session_id       — current Claude Code session UUID
//   transcript_path  — absolute path to the session's .jsonl transcript file
//
// PreToolUse additionally has:
//   tool_name        — tool being called (e.g. "Bash", "Read", "mcp__playwright__...")
//   tool_input       — object with tool-specific input fields
//   tool_use_id      — unique ID for this tool call (matches PostToolUse)
//
// PostToolUse additionally has:
//   tool_name, tool_input, tool_use_id (same as Pre)
//   tool_response    — string result from the tool
//
// Stop/SubagentStop additionally have:
//   stop_reason      — e.g. "end_turn"
//
// Note: SubagentStop fires in the subagent's own process with the subagent's
// session_id. We treat it the same as Stop for that session — mark the main
// agent of that session as completed. Unverified against real multi-agent
// sessions; flag for verification when you have a real subagent session.

const express = require("express");
const fs = require("fs");
const { db, stmts } = require("../db");
const ws = require("../ws");
const crypto = require("crypto");

const router = express.Router();

// Pending subagent queue: when Agent PreToolUse fires we push the new sub-* record ID.
// SubagentStop fires with the subagent's own session_id (unknown to us), so we
// match FIFO — subagents complete in the order they were created.
const pendingSubagentQueue = [];

// ── Token extraction from transcript JSONL ────────────────────────────────────

function readTranscriptTokens(transcriptPath) {
  // Returns { input_tokens, output_tokens } from the transcript file.
  // Reads the LAST assistant message with usage. input_tokens from that
  // message represents the full context at that turn (grows each turn, resets
  // on compaction). output_tokens is summed across all messages.
  if (!transcriptPath) return null;
  let rawLines;
  try {
    rawLines = fs.readFileSync(transcriptPath, "utf8").split("\n").filter(Boolean);
  } catch {
    return null;
  }

  let lastInputTokens = 0;
  let totalOutputTokens = 0;

  for (const line of rawLines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }

    // Transcript lines have a "message" wrapper with a "usage" field on
    // assistant turns. Some formats put usage at the root; handle both.
    const usage = entry?.message?.usage ?? entry?.usage;
    if (!usage) continue;

    const role = entry?.message?.role ?? entry?.role;
    if (role !== "assistant") continue;

    const inp = (usage.input_tokens || 0)
      + (usage.cache_creation_input_tokens || 0)
      + (usage.cache_read_input_tokens || 0);

    lastInputTokens = inp;
    totalOutputTokens += (usage.output_tokens || 0);
  }

  return { input_tokens: lastInputTokens, output_tokens: totalOutputTokens };
}

// ── Token update with compaction detection ────────────────────────────────────

function updateTokens(agentId, sessionId, transcriptPath) {
  const fresh = readTranscriptTokens(transcriptPath);
  if (!fresh) return;

  const now = new Date().toISOString();
  const stored = stmts.getTokenState.get({ id: agentId });
  if (!stored) return;

  // Daily snapshot: capture effective total at start of today, once per day.
  const today = now.slice(0, 10);
  const currentEffIn = stored.input_tokens + stored.baseline_input;
  const currentEffOut = stored.output_tokens + stored.baseline_output;
  stmts.snapshotDay.run({
    session_id: sessionId,
    date: today,
    input_snap: currentEffIn,
    output_snap: currentEffOut,
  });

  // Compaction detection: if new input reading is less than the stored raw
  // reading, the transcript was rewritten. Absorb the pre-compaction value
  // into the baseline so the effective total (input_tokens + baseline_input)
  // never decreases.
  let newBaselineIn = stored.baseline_input;
  let newBaselineOut = stored.baseline_output;

  if (fresh.input_tokens < stored.input_tokens) {
    newBaselineIn += stored.input_tokens;
  }
  if (fresh.output_tokens < stored.output_tokens) {
    newBaselineOut += stored.output_tokens;
  }

  stmts.updateAgentTokens.run({
    id: agentId,
    input_tokens: fresh.input_tokens,
    output_tokens: fresh.output_tokens,
    baseline_input: newBaselineIn,
    baseline_output: newBaselineOut,
    updated_at: now,
  });
}

// ── raw_detail builder ────────────────────────────────────────────────────────

function buildRawDetail(toolName, toolInput) {
  if (!toolInput) return null;
  const tool = (toolName || "").toLowerCase();

  if (tool === "bash") return String(toolInput.command || "");
  if (tool === "read") return String(toolInput.file_path || toolInput.path || "");
  if (tool === "write") return `${toolInput.file_path || ""}\n${toolInput.content || ""}`;
  if (tool === "edit") {
    return JSON.stringify({
      file_path: toolInput.file_path,
      old_string: (toolInput.old_string || "").slice(0, 400),
      new_string: (toolInput.new_string || "").slice(0, 400),
    });
  }
  if (tool === "websearch") return String(toolInput.query || "");
  if (tool === "webfetch") return String(toolInput.url || "");
  if (tool === "glob") return String(toolInput.pattern || "");
  if (tool === "grep") return String(toolInput.pattern || "");
  if (tool === "agent") return String(toolInput.description || toolInput.prompt || "").slice(0, 500);
  if (tool === "skill") return String(toolInput.skill || "");

  // Generic fallback — truncated JSON
  try {
    return JSON.stringify(toolInput).slice(0, 500);
  } catch {
    return null;
  }
}

function extractMcpServer(toolName) {
  // MCP tools follow the pattern mcp__<server>__<action>
  if (!toolName || !toolName.startsWith("mcp__")) return null;
  const parts = toolName.split("__");
  return parts[1] || null;
}

// ── Agent name derivation ─────────────────────────────────────────────────────

function deriveAgentName(type, sessionId, subagentType) {
  if (type === "main") return "Main agent";
  if (subagentType) return subagentType;
  return `Subagent ${sessionId.slice(0, 8)}`;
}

// ── Full agent row → API shape ────────────────────────────────────────────────

function formatAgentRow(row) {
  let toolCalls = [];
  try {
    const parsed = JSON.parse(row.tool_calls_json || "[]");
    toolCalls = parsed.map((tc) => ({
      ...tc,
      skill_loaded: tc.skill_loaded === 1 || tc.skill_loaded === true,
    }));
  } catch {}

  const mcpServers = [
    ...new Set(toolCalls.map((tc) => tc.mcp_server).filter(Boolean)),
  ];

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
}

// ── Route ─────────────────────────────────────────────────────────────────────

router.post("/event", express.json({ limit: "4mb" }), (req, res) => {
  const payload = req.body;
  if (!payload || !payload.hook_event_name || !payload.session_id) {
    return res.status(400).json({ error: "missing hook_event_name or session_id" });
  }

  const { hook_event_name, session_id, transcript_path, tool_name, tool_input, tool_use_id } = payload;
  const now = new Date().toISOString();

  try {
    handle(hook_event_name, { session_id, transcript_path, tool_name, tool_input, tool_use_id, now });
  } catch (err) {
    process.stderr.write(`[skai] hook error: ${err.message}\n`);
  }

  res.json({ ok: true });
});

function handle(eventName, { session_id, transcript_path, tool_name, tool_input, tool_use_id, now }) {
  if (eventName === "SessionStart") {
    handleSessionStart(session_id, now);
    return;
  }

  if (eventName === "PreToolUse") {
    handlePreToolUse(session_id, transcript_path, tool_name, tool_input, tool_use_id, now);
    return;
  }

  if (eventName === "PostToolUse") {
    handlePostToolUse(session_id, transcript_path, tool_name, tool_input, tool_use_id, now);
    return;
  }

  if (eventName === "Stop") {
    handleStop(session_id, now);
    return;
  }

  if (eventName === "SubagentStop") {
    handleSubagentStop(now);
    return;
  }
}

function handleSessionStart(session_id, now) {
  stmts.upsertSession.run({ id: session_id, started_at: now });
  const agentId = `${session_id}-main`;
  stmts.insertAgent.run({
    id: agentId,
    session_id,
    type: "main",
    parent_agent_id: null,
    name: "Main agent",
    subagent_type: null,
    task: null,
    started_at: now,
  });

  const agentRow = db.prepare(`SELECT a.*, '[]' AS tool_calls_json FROM agents a WHERE a.id = ?`).get(agentId);
  if (agentRow) {
    ws.broadcast("session_created", { id: session_id, status: "active", started_at: now });
    ws.broadcast("agent_created", formatAgentRow(agentRow));
  }
}

function handlePreToolUse(session_id, transcript_path, tool_name, tool_input, tool_use_id, now) {
  // Ensure session + main agent exist (may arrive before SessionStart on some setups)
  stmts.upsertSession.run({ id: session_id, started_at: now });
  const agentId = `${session_id}-main`;
  stmts.insertAgent.run({
    id: agentId,
    session_id,
    type: "main",
    parent_agent_id: null,
    name: "Main agent",
    subagent_type: null,
    task: null,
    started_at: now,
  });
  // Stop fires after every Claude turn, marking agent+session completed.
  // PreToolUse on the next turn must reset them back to active.
  stmts.reactivateAgent.run({ id: agentId, updated_at: now });
  stmts.reactivateSession.run({ id: session_id });

  // If the tool is Agent, create a subagent record
  if ((tool_name || "").toLowerCase() === "agent" && tool_use_id) {
    const subId = `sub-${tool_use_id}`;
    const subagentType = tool_input?.subagent_type || null;
    stmts.insertAgent.run({
      id: subId,
      session_id,
      type: "subagent",
      parent_agent_id: agentId,
      name: deriveAgentName("subagent", session_id, subagentType),
      subagent_type: subagentType,
      task: String(tool_input?.description || "").slice(0, 300) || null,
      started_at: now,
    });
    ws.broadcast("agent_created", formatAgentRow(db.prepare(`SELECT a.*, '[]' AS tool_calls_json FROM agents a WHERE a.id = ?`).get(subId)));
    pendingSubagentQueue.push({ subId, parentSessionId: session_id });
  }

  const tcId = tool_use_id || crypto.randomUUID();
  const mcpServer = extractMcpServer(tool_name);
  const rawDetail = buildRawDetail(tool_name, tool_input);
  const isSkill = (tool_name || "").toLowerCase() === "skill" ? 1 : 0;
  const description = isSkill
    ? String(tool_input?.skill || "").replace(/_/g, "-")
    : (tool_name || "");

  stmts.insertToolCall.run({
    id: tcId,
    agent_id: agentId,
    tool: tool_name || "unknown",
    description,
    raw_detail: rawDetail,
    mcp_server: mcpServer,
    skill_loaded: isSkill,
    started_at: now,
  });

  updateTokens(agentId, session_id, transcript_path);

  const row = stmts.listAgents.get ? null : null;
  broadcastAgent(agentId);
}

function handlePostToolUse(session_id, transcript_path, tool_name, tool_input, tool_use_id, now) {
  if (tool_use_id) {
    stmts.completeToolCall.run({ id: tool_use_id, completed_at: now });
  }

  const agentId = `${session_id}-main`;
  updateTokens(agentId, session_id, transcript_path);
  stmts.touchAgent.run({ id: agentId, updated_at: now });
  broadcastAgent(agentId);
}

function handleStop(session_id, now) {
  const agentId = `${session_id}-main`;
  stmts.updateAgentStatus.run({ id: agentId, status: "completed", ended_at: now, updated_at: now });
  stmts.endSession.run({ id: session_id, ended_at: now });

  const agentRow = queryAgentWithToolCalls(agentId);
  if (agentRow) {
    ws.broadcast("agent_updated", formatAgentRow(agentRow));
    ws.broadcast("session_updated", { id: session_id, status: "completed", ended_at: now });
  }
}

function handleSubagentStop(now) {
  // SubagentStop fires with the subagent's own session_id — different from the
  // parent's session_id and unrelated to how we stored the subagent record.
  // Pop the oldest pending subagent (FIFO) and mark it completed.
  if (pendingSubagentQueue.length === 0) return;
  const { subId } = pendingSubagentQueue.shift();
  stmts.updateAgentStatus.run({ id: subId, status: "completed", ended_at: now, updated_at: now });
  broadcastAgent(subId);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function queryAgentWithToolCalls(agentId) {
  return db.prepare(`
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
    FROM agents a WHERE a.id = ?
  `).get(agentId);
}

function broadcastAgent(agentId) {
  const row = queryAgentWithToolCalls(agentId);
  if (row) ws.broadcast("agent_updated", formatAgentRow(row));
}

module.exports = router;
