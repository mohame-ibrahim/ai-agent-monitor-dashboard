"use strict";

const { WebSocketServer } = require("ws");

let wss = null;

function init(server) {
  wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket) => {
    socket.on("error", () => {});
  });
}

function broadcast(type, data) {
  if (!wss) return;
  const msg = JSON.stringify({ type, data, timestamp: new Date().toISOString() });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

function connectionCount() {
  return wss ? wss.clients.size : 0;
}

module.exports = { init, broadcast, connectionCount };
