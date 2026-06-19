# MI Dashboard

Real-time monitoring dashboard for Claude Code agent sessions. Captures every hook event — tool calls, token usage, session starts and stops — and surfaces them live in a browser UI.

![MI Dashboard](docs/mi-dashboard-screenshot.png)

---

## What it does

MI Dashboard connects to Claude Code via its hook system. Every time Claude Code starts a tool call, finishes one, or ends a session, it fires a hook that posts JSON to the dashboard server. The server persists everything to SQLite and broadcasts updates over WebSocket to connected browsers.

**Live in the UI:**
- Active agent cards with current tool call, token counts (input ↑ / output ↓), and context-window budget bar
- Subagent hierarchy — main agents and their spawned subagents grouped by session
- Tool call detail panel — click any running tool call to see its live description and response preview
- Dismissed tracking — close the detail panel while a tool call is still running; it stays dismissed until the call completes, then clears so the next one can auto-open
- Session bar — shows current context window fill (raw input tokens / 200K) with a progress bar
- Today total — cumulative token spend for the day, midnight-reset, shown in the topbar
- Completed agents strip — collapses when agents are active, auto-expands when the last one finishes
- Stats row — active agents, sessions, total sessions, most-used tools, estimated cost

---

## Architecture

```
Claude Code  ──hooks──▶  hook-handler.js  ──POST──▶  /api/hooks/event
                                                            │
                                                       routes/hooks.js
                                                            │
                                                        db.js (SQLite)
                                                            │
                                                        ws.js (WebSocket broadcast)
                                                            │
                                              React frontend (client/src/)
```

**Backend** — Node.js + Express, port 3001. Routes: `/api/hooks` (hook ingestion), `/api/agents` (agent/session data), `/api/stats` (live counters). Database: `better-sqlite3`, single file at `data/mi-dashboard.db`.

**Hook handler** — `hooks/hook-handler.js` is a tiny Node.js script (no dependencies beyond stdlib). Claude Code calls it for each hook event, piping JSON on stdin. It POSTs to the server and exits. Fails silently so it never blocks Claude Code.

**Token tracking** — The server reads the Claude Code transcript JSONL on each `PreToolUse` and `Stop` event to extract real token counts (including cache creation/read). Compaction is detected by a drop in `input_tokens` and rolled into a cumulative baseline, so totals stay accurate across context resets.

**WebSocket** — `ws.js` maintains an in-memory set of connected clients. Every database write is followed by a broadcast of the relevant event type and payload. The frontend reconnects automatically with exponential backoff.

**Frontend** — React + TypeScript, built with Vite. Single page (`MIDashboard.tsx`), no router. Polls `/api/stats` every 5 seconds as a heartbeat; all real-time updates come over WebSocket.

---

## Setup

### 1. Install dependencies

```bash
npm install
cd client && npm install && cd ..
```

### 2. Build the frontend

```bash
cd client && npm run build && cd ..
```

### 3. Start the server

```bash
npm start
```

Server runs on `http://localhost:3001`. The built frontend is served from `client/dist/`.

For development with hot reload on both sides:

```bash
npm run dev:full
```

### 4. Wire up Claude Code hooks

Add these hooks to your Claude Code settings (`.claude/settings.json` or the global settings file):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "node /path/to/mi-dashboard/hooks/hook-handler.js PreToolUse"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "node /path/to/mi-dashboard/hooks/hook-handler.js PostToolUse"
          }
        ]
      }
    ],
    "Stop": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "node /path/to/mi-dashboard/hooks/hook-handler.js Stop"
          }
        ]
      }
    ],
    "SubagentStop": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "node /path/to/mi-dashboard/hooks/hook-handler.js SubagentStop"
          }
        ]
      }
    ]
  }
}
```

Replace `/path/to/mi-dashboard/` with the absolute path to this project. No npm install needed for the hook handler — it uses only Node.js built-ins.

### 5. Optional: custom port

Set `PORT` to change the port both the server and the hook handler use (default: 3001):

```bash
PORT=4000 npm start
```

And update the hook commands to pass the same `PORT` value:

```bash
PORT=4000 node /path/to/mi-dashboard/hooks/hook-handler.js PreToolUse
```

---

## Database

SQLite file at `data/mi-dashboard.db` (created automatically on first run, excluded from git). Schema:

- `sessions` — one row per Claude Code session
- `agents` — one row per agent (main or subagent), with token counts, baseline for compaction tracking, and status
- `events` — raw hook event log
- `daily_token_snapshots` — per-session token baseline captured at midnight for today-total calculation

On startup the server marks any `working` agent that hasn't been updated in 30 minutes as `completed`, cleaning up sessions that were killed without a Stop event.

---

## Running tests

```bash
node test-dismissed-tracking.js
```

Standalone test for the dismissed-tracking panel logic — no browser, no React, no build step required.

---

## Stack

- **Runtime:** Node.js
- **Backend:** Express, better-sqlite3, ws
- **Frontend:** React 18, TypeScript, Vite
- **Hooks:** Claude Code hook system (PreToolUse, PostToolUse, Stop, SubagentStop)
