"use strict";

const http = require("http");
const path = require("path");
const express = require("express");
const cors = require("cors");
const ws = require("./ws");

const { db } = require("./db");

// Stale-session cleanup: any agent still "working" but not updated in the last 30 minutes
// was likely killed without a Stop event (crash, SIGKILL, etc.). Mark it completed.
(function cleanupStaleSessions() {
  const threshold = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const changed = db.prepare(
    `UPDATE agents SET status='completed', ended_at=updated_at, updated_at=?
     WHERE status='working' AND updated_at < ?`
  ).run(new Date().toISOString(), threshold).changes;
  if (changed > 0) {
    db.prepare(
      `UPDATE sessions SET status='completed', ended_at=CURRENT_TIMESTAMP
       WHERE status='active' AND id NOT IN (SELECT session_id FROM agents WHERE status='working')`
    ).run();
    process.stdout.write(`[skai] startup: marked ${changed} stale agent(s) completed\n`);
  }
})();

const app = express();
const server = http.createServer(app);

ws.init(server);

app.use(cors());
app.use(express.json({ limit: "4mb" }));

app.use("/api/hooks", require("./routes/hooks"));
app.use("/api/agents", require("./routes/agents"));
app.use("/api/stats", require("./routes/stats"));
app.use("/api/pricing", require("./routes/pricing"));

// Serve built frontend in production
const distPath = path.join(__dirname, "client", "dist");
app.use(express.static(distPath));
app.get("*", (_req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  process.stdout.write(`MI Dashboard server running on http://localhost:${PORT}\n`);
});
