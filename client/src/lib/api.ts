import type { Agent, Stats } from "./types";

const BASE = "/api";

async function request<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const api = {
  agents: {
    list: (params?: { limit?: number }) => {
      const qs = params?.limit ? `?limit=${params.limit}` : "";
      return request<{ agents: Agent[] }>(`/agents${qs}`);
    },
  },
  stats: {
    get: () => request<Stats>(`/stats?tz_offset=${new Date().getTimezoneOffset()}`),
  },
};
