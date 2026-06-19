"use strict";

const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DB_PATH = process.env.SKAI_DB_PATH || path.join(__dirname, "data", "skai.db");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    status     TEXT NOT NULL DEFAULT 'active',
    started_at TEXT NOT NULL,
    ended_at   TEXT
  );

  CREATE TABLE IF NOT EXISTS agents (
    id               TEXT PRIMARY KEY,
    session_id       TEXT NOT NULL REFERENCES sessions(id),
    type             TEXT NOT NULL,
    parent_agent_id  TEXT,
    name             TEXT,
    subagent_type    TEXT,
    task             TEXT,
    status           TEXT NOT NULL DEFAULT 'working',
    input_tokens     INTEGER NOT NULL DEFAULT 0,
    output_tokens    INTEGER NOT NULL DEFAULT 0,
    baseline_input   INTEGER NOT NULL DEFAULT 0,
    baseline_output  INTEGER NOT NULL DEFAULT 0,
    started_at       TEXT NOT NULL,
    ended_at         TEXT,
    updated_at       TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tool_calls (
    id           TEXT PRIMARY KEY,
    agent_id     TEXT NOT NULL REFERENCES agents(id),
    tool         TEXT NOT NULL,
    description  TEXT,
    raw_detail   TEXT,
    mcp_server   TEXT,
    skill_loaded INTEGER NOT NULL DEFAULT 0,
    status       TEXT NOT NULL DEFAULT 'running',
    started_at   TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS daily_token_snapshots (
    session_id  TEXT NOT NULL,
    date        TEXT NOT NULL,
    input_snap  INTEGER NOT NULL DEFAULT 0,
    output_snap INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, date)
  );
`);

const stmts = {
  upsertSession: db.prepare(`
    INSERT INTO sessions (id, status, started_at)
    VALUES (@id, 'active', @started_at)
    ON CONFLICT(id) DO NOTHING
  `),

  endSession: db.prepare(`
    UPDATE sessions SET status = 'completed', ended_at = @ended_at WHERE id = @id
  `),

  insertAgent: db.prepare(`
    INSERT INTO agents (id, session_id, type, parent_agent_id, name, subagent_type, task, status, input_tokens, output_tokens, baseline_input, baseline_output, started_at, updated_at)
    VALUES (@id, @session_id, @type, @parent_agent_id, @name, @subagent_type, @task, 'working', 0, 0, 0, 0, @started_at, @started_at)
    ON CONFLICT(id) DO NOTHING
  `),

  getAgentBySession: db.prepare(`
    SELECT * FROM agents WHERE session_id = @session_id AND type = 'main' ORDER BY started_at DESC LIMIT 1
  `),

  getLatestWorkingSubagent: db.prepare(`
    SELECT * FROM agents WHERE session_id = @session_id AND type = 'subagent' AND status = 'working' ORDER BY started_at ASC LIMIT 1
  `),

  updateAgentTokens: db.prepare(`
    UPDATE agents
    SET input_tokens  = @input_tokens,
        output_tokens = @output_tokens,
        baseline_input  = @baseline_input,
        baseline_output = @baseline_output,
        updated_at    = @updated_at
    WHERE id = @id
  `),

  updateAgentStatus: db.prepare(`
    UPDATE agents SET status = @status, ended_at = @ended_at, updated_at = @updated_at WHERE id = @id
  `),

  touchAgent: db.prepare(`
    UPDATE agents SET updated_at = @updated_at WHERE id = @id
  `),

  insertToolCall: db.prepare(`
    INSERT INTO tool_calls (id, agent_id, tool, description, raw_detail, mcp_server, skill_loaded, status, started_at)
    VALUES (@id, @agent_id, @tool, @description, @raw_detail, @mcp_server, @skill_loaded, 'running', @started_at)
    ON CONFLICT(id) DO NOTHING
  `),

  completeToolCall: db.prepare(`
    UPDATE tool_calls SET status = 'completed', completed_at = @completed_at WHERE id = @id
  `),

  getToolCall: db.prepare(`SELECT * FROM tool_calls WHERE id = @id`),

  getTokenState: db.prepare(`
    SELECT input_tokens, output_tokens, baseline_input, baseline_output FROM agents WHERE id = @id
  `),

  snapshotDay: db.prepare(`
    INSERT OR IGNORE INTO daily_token_snapshots (session_id, date, input_snap, output_snap)
    VALUES (@session_id, @date, @input_snap, @output_snap)
  `),

  reactivateAgent: db.prepare(`
    UPDATE agents SET status='working', ended_at=NULL, updated_at=@updated_at
    WHERE id=@id AND status='completed'
  `),

  reactivateSession: db.prepare(`
    UPDATE sessions SET status='active', ended_at=NULL WHERE id=@id AND status='completed'
  `),

  listAgents: db.prepare(`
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
    LIMIT @limit
  `),

  statsBase: db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sessions) AS total_sessions,
      (SELECT COUNT(*) FROM sessions WHERE status = 'active') AS active_sessions,
      (SELECT COUNT(*) FROM agents WHERE status = 'working') AS active_agents,
      (SELECT COUNT(*) FROM agents) AS total_agents
  `),

  statsTodaySnap: db.prepare(`
    SELECT
      SUM((a.input_tokens + a.baseline_input) - dts.input_snap)   AS today_input,
      SUM((a.output_tokens + a.baseline_output) - dts.output_snap) AS today_output
    FROM daily_token_snapshots dts
    INNER JOIN agents a ON a.session_id = dts.session_id AND a.type = 'main'
    WHERE dts.date = @date
  `),

  getActiveSessionAgent: db.prepare(`
    SELECT a.id, a.input_tokens, a.output_tokens, a.baseline_input, a.baseline_output, a.session_id
    FROM agents a
    INNER JOIN sessions s ON s.id = a.session_id
    WHERE s.status = 'active' AND a.type = 'main'
    ORDER BY a.updated_at DESC
    LIMIT 1
  `),
};

module.exports = { db, stmts };
