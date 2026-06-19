import type { WSMessage } from "./types";

type MessageHandler = (msg: WSMessage) => void;
type ConnectionHandler = (connected: boolean) => void;

const messageHandlers = new Set<MessageHandler>();
const connectionHandlers = new Set<ConnectionHandler>();
let _connected = false;

export const eventBus = {
  get connected() {
    return _connected;
  },

  setConnected(value: boolean) {
    _connected = value;
    connectionHandlers.forEach((h) => h(value));
  },

  subscribe(handler: MessageHandler): () => void {
    messageHandlers.add(handler);
    return () => messageHandlers.delete(handler);
  },

  publish(msg: WSMessage) {
    messageHandlers.forEach((h) => h(msg));
  },

  onConnection(handler: ConnectionHandler): () => void {
    connectionHandlers.add(handler);
    return () => connectionHandlers.delete(handler);
  },
};
