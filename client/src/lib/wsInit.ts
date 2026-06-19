import { eventBus } from "./eventBus";
import type { WSMessage } from "./types";

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${location.host}/ws`;
  const socket = new WebSocket(url);

  socket.onopen = () => eventBus.setConnected(true);

  socket.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data) as WSMessage;
      eventBus.publish(msg);
    } catch {}
  };

  socket.onclose = () => {
    eventBus.setConnected(false);
    // Reconnect after 3s
    setTimeout(connect, 3000);
  };

  socket.onerror = () => socket.close();
}

connect();
