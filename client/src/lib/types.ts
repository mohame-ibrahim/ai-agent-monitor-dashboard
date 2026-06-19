export type AgentStatus = "working" | "waiting" | "completed" | "error";
export type AgentType = "main" | "subagent";

export interface AgentToolCall {
  id: string | null;
  tool: string;
  description: string;
  mcp_server: string | null;
  timestamp: string;
  status: "running" | "completed";
  response_preview?: string | null;
}

export interface Agent {
  id: string;
  session_id: string;
  name: string;
  type: AgentType;
  subagent_type: string | null;
  status: AgentStatus;
  task: string | null;
  current_tool: string | null;
  started_at: string;
  ended_at: string | null;
  updated_at: string;
  parent_agent_id: string | null;
  metadata: string | null;
  awaiting_input_since?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  baseline_input?: number;
  baseline_output?: number;
  tool_calls?: AgentToolCall[];
  todos?: unknown[] | null;
  skills?: string[];
  mcp_servers?: string[];
}

export interface Stats {
  total_sessions: number;
  active_sessions: number;
  active_agents: number;
  total_agents: number;
  total_events: number;
  events_today: number;
  ws_connections: number;
  agents_by_status: Record<string, number>;
  sessions_by_status: Record<string, number>;
  active_session_id?: string | null;
  active_session_effective_input?: number;
  active_session_effective_output?: number;
  active_session_raw_input?: number;
  today_input?: number;
  today_output?: number;
}

export interface WSMessage {
  type:
    | "session_created"
    | "session_updated"
    | "agent_created"
    | "agent_updated"
    | "new_event";
  data: unknown;
  timestamp: string;
}
