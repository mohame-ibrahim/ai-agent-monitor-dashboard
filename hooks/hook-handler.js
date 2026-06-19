#!/usr/bin/env node
// Reads Claude Code hook payload from stdin, POSTs to MI Dashboard server.
// Usage: node hook-handler.js <HookEventName>
// Claude Code passes hook data as JSON on stdin.

"use strict";

const http = require("http");

const eventName = process.argv[2] || "Unknown";
const SKAI_PORT = process.env.PORT || "3001";

let body = "";
process.stdin.on("data", (chunk) => { body += chunk; });
process.stdin.on("end", () => {
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    process.exit(0);
  }

  // Ensure hook_event_name is present (some versions of Claude Code include it;
  // for those that don't, we fill it from the CLI argument)
  if (!payload.hook_event_name) {
    payload.hook_event_name = eventName;
  }

  const data = JSON.stringify(payload);
  const options = {
    hostname: "localhost",
    port: parseInt(SKAI_PORT, 10),
    path: "/api/hooks/event",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(data),
    },
  };

  const req = http.request(options, () => {});
  req.on("error", () => {}); // fail silently so hook doesn't block Claude Code
  req.write(data);
  req.end();
});
