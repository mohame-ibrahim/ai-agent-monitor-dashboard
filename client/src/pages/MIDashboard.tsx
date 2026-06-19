import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { eventBus } from "../lib/eventBus";
import type { Agent, AgentToolCall, Stats, WSMessage } from "../lib/types";

interface SkaiToolCall extends AgentToolCall {
  raw_detail?: string | null;
  skill_loaded?: boolean;
  completed_at?: string;
}

interface DetailPanelState {
  activeToolCall: SkaiToolCall | null;
  openedBy: "auto" | "click" | null;
}

const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');
  *{margin:0;padding:0;box-sizing:border-box;}
  html,body{height:100%;}
  body{
    --accent:    oklch(72% 0.08 250);
    --accent-soft: oklch(72% 0.08 250 / 0.45);
    --text:      oklch(92% 0.006 60);
    --dim:       oklch(68% 0.01 60);
    --dimmer:    oklch(50% 0.01 60);
    --glass:     oklch(96% 0.006 60 / 0.07);
    --glass-edge:oklch(100% 0 0 / 0.13);
    --glass-shadow: oklch(0% 0 0 / 0.4);
    --code-bg:   oklch(16% 0.008 60);
    --code-text: oklch(80% 0.005 60);
    --code-dim:  oklch(56% 0.006 60);
    --danger:    oklch(68% 0.1 25);
    --sans: 'Plus Jakarta Sans', system-ui, sans-serif;
    --mono: 'JetBrains Mono', monospace;
    color: var(--text);
    font-family: var(--sans);
    overflow:hidden;
    position:relative;
  }

  /* ── DARK ILLUSTRATED BACKDROP ──────────────────────────────── */
  .bg{
    position:fixed; inset:0; z-index:0;
    background:
      radial-gradient(ellipse 900px 700px at 10% -5%, oklch(28% 0.03 250 / 0.7), transparent 60%),
      radial-gradient(ellipse 800px 800px at 100% 105%, oklch(22% 0.025 200 / 0.5), transparent 65%),
      linear-gradient(170deg, oklch(15% 0.012 250) 0%, oklch(11% 0.01 240) 55%, oklch(8% 0.008 235) 100%);
  }
  .lines{ position:fixed; inset:0; z-index:0; opacity:0.35; }
  .grain{
    position:fixed; inset:0; z-index:0; opacity:0.4; mix-blend-mode:overlay;
    background-image: radial-gradient(oklch(100% 0 0 / 0.3) 0.6px, transparent 0.6px);
    background-size: 2.6px 2.6px;
  }
  .credit{
    position:fixed; bottom:14px; left:0; right:0; text-align:center;
    font-size:10px; color:oklch(100% 0 0 / 0.18); letter-spacing:0.04em;
    z-index:0; pointer-events:none;
  }

  /* ── GLASS — single crisp top-edge gloss line ONLY. ────────────
     DO NOT add a diagonal sheen/wash overlay across the panel.
     This was tried and explicitly rejected — it caused a white glare
     that obscured content. Gloss = this one thin line. Nothing else. */
  .plate{
    position:relative; z-index:2; background:var(--glass);
    backdrop-filter:blur(22px) saturate(150%) brightness(1.05);
    -webkit-backdrop-filter:blur(22px) saturate(150%) brightness(1.05);
    border:1px solid var(--glass-edge); border-radius:18px;
    box-shadow:
      inset 0 1px 0 oklch(100% 0 0 / 0.16),
      inset 0 -1px 0 oklch(0% 0 0 / 0.2),
      0 2px 6px var(--glass-shadow),
      0 18px 40px -12px var(--glass-shadow);
    overflow:hidden;
  }
  .plate::before{
    content:''; position:absolute; top:0; left:14px; right:14px; height:1px;
    background: linear-gradient(90deg, transparent, oklch(100% 0 0 / 0.5) 30%, oklch(100% 0 0 / 0.5) 70%, transparent);
    z-index:1;
  }

  /* ── SHELL — one page, no nav, no menus ─────────────────────── */
  .shell{
    position:relative; z-index:2;
    display:flex; flex-direction:column;
    height:100vh; padding:20px; gap:12px;
  }

  /* ── TOP BAR ─────────────────────────────────────────────────── */
  .topbar{ display:flex; align-items:center; justify-content:space-between; padding:13px 22px; flex-shrink:0; }
  .brand{ display:flex; align-items:center; gap:11px; }
  .mark{ width:7px; height:7px; border-radius:50%; background:var(--accent); animation:breathe 4s ease-in-out infinite; box-shadow:0 0 8px var(--accent-soft); }
  @keyframes breathe{ 0%,100%{opacity:.55;} 50%{opacity:1;} }
  .name{ font-weight:600; font-size:16px; letter-spacing:-0.01em; color:var(--text); }
  .sub{ font-size:11px; color:var(--dimmer); margin-left:4px; font-weight:400; }
  .tokensbar{ display:flex; align-items:center; gap:18px; }
  .tokenblock{ text-align:right; }
  .tokval{ font-family:var(--mono); font-size:13.5px; font-weight:500; color:var(--text); }
  .toklabel{ font-size:9px; color:var(--dimmer); margin-top:1px; }
  .clock{ font-family:var(--mono); font-size:15px; font-weight:500; color:var(--text); text-align:center; }
  .date{ font-family:var(--mono); font-size:9px; color:var(--dimmer); text-align:center; margin-top:2px; }
  .pill{ display:flex; align-items:center; gap:6px; padding:6px 13px; border-radius:18px; background:oklch(100% 0 0 / 0.06); border:1px solid oklch(100% 0 0 / 0.12); font-size:11px; color:var(--dim); font-weight:500; }
  .pill.err{ color: oklch(70% 0.15 25); }
  .pdot{ width:5px; height:5px; border-radius:50%; background:var(--accent); animation:breathe 2.6s ease-in-out infinite; }
  .pill.err .pdot{ background: oklch(70% 0.15 25); animation:none; }

  /* ── MAIN ROW — board + optional detail panel ───────────────── */
  .mainrow{ flex:1; display:flex; gap:10px; min-height:0; }
  .board{ flex:1; min-width:0; display:flex; flex-direction:column; gap:12px; overflow-y:auto; padding-right:4px; }
  .board::-webkit-scrollbar{ width:4px; }
  .board::-webkit-scrollbar-thumb{ background:oklch(100% 0 0 / 0.1); border-radius:2px; }

  .agentcard{ padding:18px 20px; transition: box-shadow .4s ease; }
  .agentcard.just-updated{ animation: pulseupdate 1.1s ease; }
  @keyframes pulseupdate{
    0%{ box-shadow: inset 0 1px 0 oklch(100% 0 0 / 0.16), inset 0 -1px 0 oklch(0% 0 0 / 0.2), 0 0 0 2px var(--accent-soft); }
    100%{ box-shadow: inset 0 1px 0 oklch(100% 0 0 / 0.16), inset 0 -1px 0 oklch(0% 0 0 / 0.2), 0 0 0 0 transparent; }
  }
  .agenttop{ display:flex; align-items:flex-start; justify-content:space-between; margin-bottom:12px; }
  .agentinfo{ display:flex; align-items:center; gap:10px; }
  .statusdot{ width:7px; height:7px; border-radius:50%; flex-shrink:0; position:relative; }
  .dot-active{ background:var(--accent); box-shadow:0 0 8px var(--accent-soft); }
  .dot-active::after{
    content:''; position:absolute; inset:-4px; border-radius:50%;
    border:1px solid var(--accent-soft);
    animation: radarsoft 2.4s ease-out infinite;
  }
  @keyframes radarsoft{ 0%{ transform:scale(0.6); opacity:0.7; } 100%{ transform:scale(1.8); opacity:0; } }
  .dot-idle{ background:oklch(45% 0.01 60); }
  .agentname{ font-weight:600; font-size:14.5px; color:var(--text); }
  .agenttype{ font-size:10.5px; color:var(--dimmer); margin-left:6px; font-weight:400; }
  .tokens{ text-align:right; }
  .currenttask{ font-size:12px; color:var(--dim); margin-bottom:10px; line-height:1.5; display:flex; align-items:baseline; gap:5px; }
  .currenttask b{ color:var(--text); font-weight:500; }
  .currenttask.can-reopen{ cursor:pointer; }
  .currenttask.can-reopen:hover{ color:var(--text); }
  .reopen-hint{ font-size:9px; color:var(--accent); opacity:0; transition:opacity 0.15s; flex-shrink:0; }
  .currenttask.can-reopen:hover .reopen-hint{ opacity:0.8; }
  .budgetwrap{ margin-bottom:12px; }
  .budgetbar{ height:3px; border-radius:2px; background:oklch(100% 0 0 / 0.08); overflow:hidden; }
  .budgetfill{ height:100%; background:var(--accent); border-radius:2px; box-shadow:0 0 6px var(--accent-soft); transition:width .6s ease; }
  .budgetlabel{ font-size:9px; color:var(--dimmer); margin-top:4px; }
  .divider{ height:1px; background:oklch(100% 0 0 / 0.07); margin-bottom:10px; }

  .inlinefeed{ display:flex; flex-direction:column; gap:7px; max-height: 280px; overflow-y:auto; }
  .inlinefeed::-webkit-scrollbar{ width:3px; }
  .inlinefeed::-webkit-scrollbar-thumb{ background:oklch(100% 0 0 / 0.1); border-radius:2px; }
  .feeditem{ display:flex; align-items:flex-start; gap:9px; animation: fadein .4s ease; }
  @keyframes fadein{ from{ opacity:0; transform:translateY(-4px); } to{ opacity:1; transform:translateY(0); } }
  .feedbody{ flex:1; min-width:0; }
  .feedmsg{ font-size:11.5px; color:var(--dim); line-height:1.45; word-break:break-word; }
  .feedmsg b{ color:var(--text); font-weight:500; }
  .feedtime{ font-family:var(--mono); font-size:9px; color:var(--dimmer); flex-shrink:0; padding-top:1px; }

  /* completed agents collapsed strip */
  .completedstrip{ padding:14px 20px; cursor:pointer; user-select:none; }
  .completedhead{ display:flex; align-items:center; justify-content:space-between; }
  .completedlabel{ font-size:11.5px; color:var(--dim); font-weight:500; }
  .completedcount{ font-family:var(--mono); font-size:10px; color:var(--dimmer); }
  .completedarrow{ font-size:10px; color:var(--dimmer); transition:transform .3s ease; }
  .completedarrow.open{ transform:rotate(90deg); }
  .completedlist{ max-height:0; overflow:hidden; transition:max-height .35s ease; }
  .completedlist.open{ max-height:320px; overflow-y:auto; margin-top:10px; }
  .completedrow{ display:flex; align-items:center; justify-content:space-between; padding:7px 0; border-top:1px solid oklch(100% 0 0 / 0.05); font-size:11px; }
  .completedrow:first-child{ border-top:none; }
  .completedname{ color:var(--dim); }
  .completedmeta{ font-family:var(--mono); font-size:9.5px; color:var(--dimmer); }

  .skeleton{ display:flex; flex-direction:column; gap:8px; }
  .skline{ height:10px; border-radius:5px; background:linear-gradient(90deg, oklch(100% 0 0 / 0.05), oklch(100% 0 0 / 0.12), oklch(100% 0 0 / 0.05)); background-size:200% 100%; animation:shimmer 1.6s ease-in-out infinite; }
  @keyframes shimmer{ 0%{ background-position:200% 0; } 100%{ background-position:-200% 0; } }

  /* ── BOTTOM METRICS ──────────────────────────────────────────── */
  .metrics{ display:flex; gap:10px; padding:14px 20px; flex-shrink:0; }
  .metric{ flex:1; display:flex; flex-direction:column; gap:3px; }
  .mlabel{ font-size:9.5px; color:var(--dimmer); font-weight:500; }
  .mvalue{ font-weight:600; font-size:20px; color:var(--text); font-family:var(--mono); }

  /* ---- Top bar stat blocks ---- */
  .statgrp{ display:flex; align-items:center; gap:20px; }
  .statblock{ text-align:right; }
  .statval{ font-family:var(--mono); font-size:12px; font-weight:500; color:var(--text); }
  .statlabel{ font-size:8.5px; color:var(--dimmer); margin-top:1px; }

  /* ---- Session usage bar (topbar) ---- */
  .sessionusage{ display:flex; flex-direction:column; gap:5px; width:220px; }
  .sessionusage-top{ display:flex; align-items:baseline; gap:7px; }
  .sessionusage-val{ font-family:var(--mono); font-size:13px; font-weight:500; color:var(--text); }
  .sessionusage-label{ font-size:8.5px; color:var(--dimmer); }
  .sessionusage-bar{ height:3px; background:oklch(100% 0 0 / 0.08); border-radius:2px; overflow:hidden; }
  .sessionusage-fill{ height:100%; background:var(--accent); border-radius:2px; box-shadow:0 0 6px var(--accent-soft); transition:width .6s ease; }
  .sessionusage-sub{ font-size:8.5px; color:var(--dimmer); }

  /* ---- Daily timeline strip ---- */
  .timeline{ display:flex; align-items:center; gap:3px; padding:8px 20px; flex-shrink:0; }
  .timelabel{ font-size:8.5px; color:var(--dimmer); margin-right:8px; flex-shrink:0; }
  .timetick{ flex:1; height:14px; border-radius:2px; background:oklch(100% 0 0 / 0.05); }
  .timetick.active{ background:var(--accent-soft); }
  .timetick.now{ background:var(--accent); }

  /* ---- Per-card typing indicator ---- */
  .typing{ display:inline-flex; gap:2px; }
  .typing span{ width:3px; height:3px; border-radius:50%; background:var(--accent); animation:skai-typedot 1.2s ease-in-out infinite; }
  .typing span:nth-child(2){ animation-delay:.2s; }
  .typing span:nth-child(3){ animation-delay:.4s; }
  @keyframes skai-typedot{ 0%,100%{opacity:.25;} 50%{opacity:1;} }

  /* ---- Per-card mini stat row (files / todo step / mcp servers) ---- */
  .miniwrap{ display:flex; gap:13px; margin-bottom:9px; flex-wrap:wrap; }
  .ministat{ font-size:9px; color:var(--dimmer); }
  .ministat b{ color:var(--dim); font-weight:500; }

  /* ---- Feed entry blink (fires once per new entry, does not loop) ---- */
  .feedblink{ width:5px; height:5px; border-radius:50%; background:var(--accent); flex-shrink:0; margin-top:4px; animation:skai-blink 1.6s ease-out 1; }
  @keyframes skai-blink{
    0%{ box-shadow:0 0 0 0 var(--accent-soft); }
    70%{ box-shadow:0 0 0 6px transparent; }
    100%{ box-shadow:0 0 0 0 transparent; }
  }
  .feeditem.clickable{ cursor:pointer; padding:2px 4px; margin:-2px -4px; border-radius:6px; transition:background .2s; }
  .feeditem.clickable:hover{ background:oklch(100% 0 0 / 0.04); }
  .feedmeta{ font-size:8.5px; color:var(--dimmer); margin-top:2px; }

  /* ---- Live detail panel ---- */
  .detailpanel{
    width:320px; flex-shrink:0; padding:17px;
    display:flex; flex-direction:column; gap:11px;
    animation: skai-panelin .4s cubic-bezier(.16,1,.3,1);
  }
  @keyframes skai-panelin{ from{ opacity:0; transform:translateX(20px); } to{ opacity:1; transform:translateX(0); } }
  .detailhead{ display:flex; align-items:center; justify-content:space-between; }
  .detailtitle{ font-size:11.5px; font-weight:600; display:flex; align-items:center; gap:7px; }
  .detailclose{ font-size:10px; color:var(--dimmer); cursor:pointer; }
  .detailclose:hover{ color:var(--dim); }
  .detailmeta{ font-size:9.5px; color:var(--dimmer); margin-top:-6px; }
  .detailcode{
    flex:1; font-family:var(--mono); font-size:10px; color:var(--code-text);
    background:var(--code-bg); border:1px solid oklch(100% 0 0 / 0.05);
    border-radius:10px; padding:12px; line-height:1.7; overflow-y:auto;
    white-space:pre-wrap; word-break:break-word;
  }
  .detailcode .add{ color:var(--accent); }
  .detailcode .rem{ color:var(--danger); opacity:0.85; }
  .detailcursor{ display:inline-block; width:6px; height:11px; background:var(--accent); animation:skai-cursorblink 1s step-end infinite; margin-left:1px; vertical-align:middle; }
  @keyframes skai-cursorblink{ 50%{ opacity:0; } }
  .copybtn{ font-size:9px; color:var(--dimmer); cursor:pointer; display:flex; align-items:center; gap:5px; }
  .copybtn:hover{ color:var(--dim); }
  .copybtn.copied{ color:var(--accent); }

  /* ---- Completed strip — expandable daily summary ---- */
  .summaryrow{ display:flex; gap:16px; margin-top:10px; padding-top:10px; border-top:1px solid oklch(100% 0 0 / 0.06); }
  .summaryitem{ font-size:9.5px; color:var(--dimmer); }
  .summaryitem b{ color:var(--dim); font-family:var(--mono); }

  /* ---- Most-used-tools ranking (bottom metrics) ---- */
  .rankrow{ display:flex; flex-direction:column; gap:4px; }
  .rankitem{ display:flex; align-items:center; gap:6px; font-size:9px; }
  .rankname{ color:var(--dim); width:50px; flex-shrink:0; }
  .rankbar{ flex:1; height:3px; border-radius:2px; background:oklch(100% 0 0 / 0.08); overflow:hidden; }
  .rankfill{ height:100%; background:var(--accent); border-radius:2px; }
`;

// ─── Helper functions ──────────────────────────────────────────────────────────

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "K";
  return String(n);
}

function fmtCost(n: number): string {
  return `$${n.toFixed(2)}`;
}

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "finished";
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `finished ${mins} min ago`;
  return `finished ${Math.floor(mins / 60)}h ago`;
}

function parseTcs(raw: unknown): SkaiToolCall[] {
  if (!raw) return [];
  if (typeof raw === "string") {
    try { return JSON.parse(raw) as SkaiToolCall[]; } catch { return []; }
  }
  if (Array.isArray(raw)) return raw as SkaiToolCall[];
  return [];
}

function narrateToolCall(tc: SkaiToolCall): string {
  const tool = (tc.tool || "").toLowerCase();
  const done = tc.status === "completed";

  if (tc.skill_loaded || tool === "skill") {
    const plain = (tc.description || "").replace(/<[^>]+>/g, "").trim();
    const m = plain.match(/(?:loaded?\s+)?([a-z][\w-]+(?:-[\w]+)+)/i);
    if (m?.[1]) return `Loaded the ${m[1]} skill.`;
    return "Loaded a skill.";
  }

  if (tool === "bash") return done ? "Command finished." : "Running a command.";
  if (tool === "read") return done ? "File read." : "Reading a file.";
  if (tool === "write") return done ? "Changes saved." : "Writing changes.";
  if (tool === "edit") return done ? "Changes saved." : "Writing changes.";
  if (tool === "glob") return done ? "Files found." : "Searching files.";
  if (tool === "grep") return done ? "Search complete." : "Searching code.";
  if (tool === "webfetch") return done ? "Page fetched." : "Fetching a page.";
  if (tool === "websearch") return done ? "Search results received." : "Searching the web.";
  if (tool === "agent") return done ? "Agent task complete." : "Spawning an agent.";
  if (tool === "toolsearch") return done ? "Tool schema loaded." : "Loading tool schema.";
  if (tool === "todowrite") return done ? "Tasks updated." : "Updating tasks.";
  if (tool === "taskcreate") return done ? "Task created." : "Creating a task.";
  if (tool === "taskupdate") return done ? "Task updated." : "Updating a task.";
  if (tool === "sendmessage") return done ? "Message sent." : "Sending a message.";
  if (tool === "notebookedit") return done ? "Notebook updated." : "Editing notebook.";

  if (tool.startsWith("mcp__")) {
    const parts = tool.split("__");
    const action = parts.slice(2).join("_");
    if (action.includes("screenshot")) return done ? "Screenshot captured." : "Taking a screenshot.";
    if (action.includes("navigate")) return done ? "Page loaded." : "Navigating to page.";
    if (action.includes("click")) return done ? "Element clicked." : "Clicking an element.";
    if (action.includes("type") || action.includes("fill")) return done ? "Text entered." : "Entering text.";
    if (action.includes("read") || action.includes("get_file") || action.includes("read_file")) return done ? "File read." : "Reading a file.";
    if (action.includes("write_file") || action.includes("create")) return done ? "File written." : "Writing a file.";
    if (action.includes("search")) return done ? "Search complete." : "Searching.";
    if (action.includes("snapshot")) return done ? "Page snapshot taken." : "Taking page snapshot.";
    if (action.includes("scroll")) return done ? "Scrolled." : "Scrolling page.";
    if (action.includes("hover")) return done ? "Element hovered." : "Hovering over element.";
    const server = parts[1] ?? "tool";
    return done ? `${server} action complete.` : `Using ${server}.`;
  }

  const clean = tc.tool
    .replace(/^mcp__[\w]+__/, "")
    .replace(/_/g, " ")
    .replace(/([A-Z])/g, " $1")
    .trim()
    .toLowerCase();
  return done ? `${clean} complete.` : `Running ${clean}.`;
}

// ─── Session-level aggregation and stat helpers ───────────────────────────────


function countSkillsUsedToday(agents: Agent[]): number {
  const skillNames = new Set<string>();
  for (const agent of agents) {
    const tcs = parseTcs(agent.tool_calls);
    for (const tc of tcs) {
      if (tc.skill_loaded) {
        const plain = (tc.description || "").replace(/<[^>]+>/g, "").trim();
        const m = plain.match(/([a-z][\w-]+(?:-[\w]+)+)/i);
        skillNames.add(m?.[1] || "unknown-skill");
      }
    }
  }
  return skillNames.size;
}

function extractFilePath(tc: SkaiToolCall): string | null {
  if (!tc.raw_detail) return null;
  const tool = (tc.tool || "").toLowerCase();
  if (tool === "write") return tc.raw_detail.split("\n")[0] || null;
  if (tool === "edit") {
    try { return (JSON.parse(tc.raw_detail) as { file_path?: string }).file_path || null; }
    catch { return null; }
  }
  if (tool === "read") return tc.raw_detail || null;
  return null;
}

function countFilesTouchedToday(agents: Agent[]): { count: number; modified: number; created: number } {
  const paths = new Set<string>();
  let modified = 0, created = 0;
  for (const agent of agents) {
    const tcs = parseTcs(agent.tool_calls);
    for (const tc of tcs) {
      const tool = (tc.tool || "").toLowerCase();
      if (tool === "write" || tool === "edit") {
        const path = extractFilePath(tc);
        if (path) {
          paths.add(path);
          if (tool === "write") created++;
          else modified++;
        }
      }
    }
  }
  return { count: paths.size, modified, created };
}

function computeDurationLabel(tc: SkaiToolCall): string | null {
  if (tc.status !== "completed") return null;
  if (!tc.timestamp || !tc.completed_at) return null;
  const deltaSec = (new Date(tc.completed_at).getTime() - new Date(tc.timestamp).getTime()) / 1000;
  if (!Number.isFinite(deltaSec) || deltaSec < 0) return null;
  return deltaSec < 60 ? `${deltaSec.toFixed(1)}s` : `${Math.floor(deltaSec / 60)}m ${Math.round(deltaSec % 60)}s`;
}

function computeRunningDuration(startedAt: string | null | undefined, now: Date): string {
  if (!startedAt) return "—";
  const deltaSec = Math.max(0, (now.getTime() - new Date(startedAt).getTime()) / 1000);
  const totalMins = Math.floor(deltaSec / 60);
  if (totalMins >= 60) {
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return `${hours}h ${mins}m`;
  }
  const secs = Math.floor(deltaSec % 60);
  return totalMins > 0 ? `${totalMins}m ${secs}s` : `${secs}s`;
}

function rankToolsToday(agents: Agent[], topN = 3): { tool: string; count: number; pct: number }[] {
  const counts = new Map<string, number>();
  for (const agent of agents) {
    for (const tc of parseTcs(agent.tool_calls)) {
      const key = tc.tool || "unknown";
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, topN);
  const max = sorted[0]?.[1] || 1;
  return sorted.map(([tool, count]) => ({ tool, count, pct: Math.round((count / max) * 100) }));
}

function bucketActivityByHour(eventTimestamps: string[]): boolean[] {
  const buckets = new Array(24).fill(false);
  const today = new Date().toDateString();
  for (const ts of eventTimestamps) {
    const d = new Date(ts);
    if (d.toDateString() === today) buckets[d.getHours()] = true;
  }
  return buckets;
}

function computeBusiestHour(timestamps: string[]): string {
  const counts = new Array(24).fill(0);
  const today = new Date().toDateString();
  for (const ts of timestamps) {
    const d = new Date(ts);
    if (d.toDateString() === today) counts[d.getHours()]++;
  }
  const max = Math.max(...counts);
  if (max === 0) return "—";
  const h = counts.indexOf(max);
  return `${String(h).padStart(2, "0")}:00`;
}

function useTypewriter(fullText: string, active: boolean): string {
  const [revealed, setRevealed] = useState("");
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active || !fullText) {
      setRevealed(active ? "" : fullText);
      return;
    }
    setRevealed("");
    const totalChars = fullText.length;
    const totalDurationMs = 1200;
    const chunksNeeded = Math.max(1, Math.floor(totalDurationMs / 16));
    const charsPerChunk = Math.max(1, Math.ceil(totalChars / chunksNeeded));
    let pos = 0;

    function step() {
      pos = Math.min(totalChars, pos + charsPerChunk);
      setRevealed(fullText.slice(0, pos));
      if (pos < totalChars) frameRef.current = requestAnimationFrame(step);
    }
    frameRef.current = requestAnimationFrame(step);
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [fullText, active]);

  return revealed;
}

function parseEditDiff(rawDetail: string): { filePath: string | null; oldLine: string | null; newLine: string | null } {
  try {
    const parsed = JSON.parse(rawDetail) as { file_path?: string; old_string?: string; new_string?: string };
    return { filePath: parsed.file_path || null, oldLine: parsed.old_string || null, newLine: parsed.new_string || null };
  } catch {
    return { filePath: null, oldLine: null, newLine: null };
  }
}

function shouldAutoOpen(tc: SkaiToolCall, now: Date): boolean {
  if (tc.status !== "running") return false;
  if (!tc.timestamp) return false;
  return (now.getTime() - new Date(tc.timestamp).getTime()) / 1000 > 2;
}

// ─── Components ───────────────────────────────────────────────────────────────

function DetailPanel({ toolCall, onClose }: { toolCall: SkaiToolCall; onClose: () => void }) {
  const revealedText = useTypewriter(toolCall.raw_detail || "", true);
  const isEdit = (toolCall.tool || "").toLowerCase() === "edit";
  const diff = isEdit && toolCall.raw_detail ? parseEditDiff(toolCall.raw_detail) : null;

  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(toolCall.raw_detail || "");
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="plate detailpanel">
      <div className="detailhead">
        <div className="detailtitle">
          <span style={{ color: "var(--accent)" }}>●</span>
          {narrateToolCall(toolCall)}
        </div>
        <span className="detailclose" onClick={onClose}>close</span>
      </div>
      {diff?.filePath && <div className="detailmeta">{diff.filePath}</div>}
      <div className="detailcode">
        {diff ? (
          <>
            {diff.oldLine && <span className="rem">- {diff.oldLine}</span>}
            {diff.oldLine && <br />}
            {diff.newLine && <span className="add">+ {diff.newLine}</span>}
          </>
        ) : (
          <>{revealedText}<span className="detailcursor" /></>
        )}
      </div>
      <div className={`copybtn${copied ? " copied" : ""}`} onClick={handleCopy}>
        ⧉ {copied ? "copied" : "copy"}
      </div>
    </div>
  );
}

interface ActiveCardProps {
  agent: Agent;
  isPulsing: boolean;
  allAgents: Agent[];
  freshTcIds: Set<string>;
  openDetailPanel: (tc: SkaiToolCall, by: "auto" | "click") => void;
  now: Date;
}

function ActiveCard({ agent, isPulsing, allAgents, freshTcIds, openDetailPanel, now }: ActiveCardProps) {
  const tcs = parseTcs(agent.tool_calls).slice(0, 8);
  const dotClass = `statusdot ${agent.status === "working" ? "dot-active" : "dot-idle"}`;
  const budgetPct = agent.type === "main"
    ? Math.min(100, Math.round(((agent.input_tokens || 0) / 200_000) * 100))
    : 0;
  const parent = agent.parent_agent_id
    ? allAgents.find(a => a.id === agent.parent_agent_id)
    : null;

  const currentTc = tcs.find(tc => tc.status === "running") ?? tcs[0] ?? null;
  const agentFiles = countFilesTouchedToday([agent]);
  const agentMcpServers: string[] = agent.mcp_servers || [];

  return (
    <div className={`plate agentcard${isPulsing ? " just-updated" : ""}`} data-agent-id={agent.id}>
      <div className="agenttop">
        <div className="agentinfo">
          <div className={dotClass}></div>
          <span className="agentname">{agent.name}</span>
          <span className="agenttype">
            {agent.subagent_type || agent.type} · {agent.status}
            {parent && (
              <> · <span style={{ opacity: 0.55 }}>↑ {parent.name}</span></>
            )}
          </span>
        </div>
        <div className="tokens">
          <div className="tokval">
            {fmtTokens(agent.input_tokens || 0)} ↑ {fmtTokens(agent.output_tokens || 0)} ↓
          </div>
          <div className="toklabel">
            {agent.type === "main" ? computeRunningDuration(agent.started_at, now) : `session ${agent.session_id.slice(0, 8)}`}
          </div>
        </div>
      </div>

      <div
        className={`currenttask${currentTc ? " can-reopen" : ""}`}
        onClick={currentTc ? () => openDetailPanel(currentTc, "click") : undefined}
      >
        <span>{currentTc ? narrateToolCall(currentTc) : (agent.task || "—")}</span>
        {currentTc && <span className="reopen-hint">▸ view</span>}
        {agent.status === "working" && (
          <span className="typing"><span></span><span></span><span></span></span>
        )}
      </div>

      <div className="miniwrap">
        <span className="ministat">
          <b>{agentFiles.modified}</b> modified · <b>{agentFiles.created}</b> created
        </span>
        {agentMcpServers.length > 0 && (
          <span className="ministat">{agentMcpServers.join(" · ")}</span>
        )}
      </div>

      {agent.type === "main" && (
        <div className="budgetwrap">
          <div className="budgetbar">
            <div className="budgetfill" style={{ width: `${budgetPct}%` }}></div>
          </div>
          <div className="budgetlabel">{budgetPct}% of 200K ctx · {fmtTokens((agent.input_tokens || 0) + (agent.output_tokens || 0) + (agent.baseline_input || 0) + (agent.baseline_output || 0))} total</div>
        </div>
      )}
      <div className="divider"></div>
      <div className="inlinefeed">
        {tcs.map((tc, i) => {
          const isFresh = !!(tc.id && freshTcIds.has(tc.id));
          const durationLabel = computeDurationLabel(tc);
          const filePath = extractFilePath(tc);
          // isClickable requires completed_at which doesn't exist server-side yet
          const isClickable = false;
          return (
            <div
              className={`feeditem${isClickable ? " clickable" : ""}`}
              key={tc.id ?? i}
              onClick={isClickable ? () => openDetailPanel(tc, "click") : undefined}
            >
              {isFresh && <div className="feedblink" />}
              <div className="feedbody">
                <div className="feedmsg">
                  {narrateToolCall(tc)}
                  {durationLabel && <span style={{ color: "var(--dimmer)" }}> · {durationLabel}</span>}
                </div>
                {filePath && <div className="feedmeta">{filePath}</div>}
              </div>
              <span className="feedtime">{tc.timestamp ? new Date(tc.timestamp).toTimeString().slice(0, 8) : ""}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface CompletedStripProps {
  agents: Agent[];
  open: boolean;
  onToggle: () => void;
  todayTotalTokens: number;
  todayEstCost: number;
  busiestHour: string;
}

function CompletedStrip({ agents, open, onToggle, todayTotalTokens, todayEstCost, busiestHour }: CompletedStripProps) {
  return (
    <div className="plate completedstrip" onClick={onToggle}>
      <div className="completedhead">
        <span className="completedlabel">Completed agents</span>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span className="completedcount">{agents.length}</span>
          <span className={`completedarrow${open ? " open" : ""}`}>▶</span>
        </div>
      </div>
      <div className={`completedlist${open ? " open" : ""}`}>
        {agents.map(a => (
          <div className="completedrow" key={a.id}>
            <span className="completedname">{a.name}</span>
            <span className="completedmeta">
              {timeAgo(a.ended_at)} · {fmtTokens((a.input_tokens || 0) + (a.output_tokens || 0))} tokens
            </span>
          </div>
        ))}
        {open && (
          <div className="summaryrow">
            <span className="summaryitem">today total <b>{fmtTokens(todayTotalTokens)} tok</b></span>
            <span className="summaryitem">est. cost <b>{fmtCost(todayEstCost)}</b></span>
            <span className="summaryitem">busiest hour <b>{busiestHour}</b></span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export function MIDashboard() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [completedOpen, setCompletedOpen] = useState(false);
  const [connected, setConnected] = useState(eventBus.connected);
  const [pulsing, setPulsing] = useState<Set<string>>(new Set());
  const [freshTcIds, setFreshTcIds] = useState<Set<string>>(new Set());
  const [clock, setClock] = useState("");
  const [dateval, setDateval] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [todayEstCost, setTodayEstCost] = useState(0);
  const [detailPanelState, setDetailPanelState] = useState<DetailPanelState>({
    activeToolCall: null,
    openedBy: null,
  });
  const dismissedTcIdsRef = useRef<Set<string>>(new Set());
  const detailPanelRef = useRef(detailPanelState);
  detailPanelRef.current = detailPanelState;

  useEffect(() => {
    const el = document.createElement("style");
    el.textContent = CSS;
    document.head.appendChild(el);
    const prevTitle = document.title;
    document.title = "MI Dashboard — Agent Operations";
    return () => {
      document.head.removeChild(el);
      document.title = prevTitle;
    };
  }, []);

  useEffect(() => {
    const update = () => {
      const d = new Date();
      setClock(d.toTimeString().slice(0, 8));
      setDateval(d.toDateString());
      setNow(d);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const res = await api.agents.list({ limit: 200 });
      setAgents(res.agents);
    } catch {}
  }, []);

  const fetchStats = useCallback(async () => {
    try {
      setStats(await api.stats.get());
    } catch {}
  }, []);

  useEffect(() => {
    fetchAgents();
    fetchStats();
    const t1 = setInterval(fetchAgents, 5000);
    const t2 = setInterval(fetchStats, 10000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, [fetchAgents, fetchStats]);

  useEffect(() => {
    const unsub = eventBus.subscribe((msg: WSMessage) => {
      if (msg.type === "agent_created") {
        fetchAgents();
      } else if (msg.type === "agent_updated") {
        const incoming = msg.data as Agent;
        const toolCalls = parseTcs((incoming as unknown as Record<string, unknown>).tool_calls) as AgentToolCall[];
        const updated: Agent = { ...incoming, tool_calls: toolCalls };
        setAgents(prev => {
          const idx = prev.findIndex(a => a.id === updated.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = updated;
            return next;
          }
          return [updated, ...prev];
        });
        setPulsing(prev => new Set([...prev, updated.id]));
        setTimeout(() => {
          setPulsing(prev => {
            const next = new Set(prev);
            next.delete(updated.id);
            return next;
          });
        }, 1200);
        // Track the newest TC for the blink animation
        const newest = (toolCalls as SkaiToolCall[])[0];
        if (newest?.id) {
          const tcId = newest.id;
          setFreshTcIds(prev => new Set([...prev, tcId]));
          setTimeout(() => {
            setFreshTcIds(prev => {
              const next = new Set(prev);
              next.delete(tcId);
              return next;
            });
          }, 2000);
        }
      }
    });
    const unsubConn = eventBus.onConnection(setConnected);
    return () => { unsub(); unsubConn(); };
  }, [fetchAgents]);

  const activeAgents = agents.filter(a => a.status === "working" || a.status === "waiting");
  const completedAgents = agents.filter(a => a.status === "completed" || a.status === "error");

  const currentSessionId = activeAgents
    .slice()
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))[0]?.session_id ?? null;
  const sessionAgents = currentSessionId
    ? activeAgents.filter(a => a.session_id === currentSessionId)
    : activeAgents;

  const currentMainAgent = currentSessionId
    ? sessionAgents.find(a => a.type === "main") ?? null
    : null;
  // Today total — resets at midnight, used as the main topbar number.
  // stats.today_input/output are already baseline-corrected cumulative deltas from /api/stats.
  const todayTotal = typeof stats?.today_input === "number"
    ? (stats.today_input + (stats.today_output ?? 0))
    : 0;

  // Context window bar: input_tokens only vs 200K limit.
  // Falls back to stats-provided raw input (which uses the fallback agent query in stats.js)
  // so the bar stays frozen at the last known value when no session is active, instead of zeroing.
  const sessionRawInput = currentMainAgent?.input_tokens ?? stats?.active_session_raw_input ?? 0;
  const sessionBarPct = Math.min(100, (sessionRawInput / 200_000) * 100);

  const skillsUsedToday = countSkillsUsedToday(agents);
  const filesTouchedToday = countFilesTouchedToday(agents);
  const allTcTimestamps = agents.flatMap(a => parseTcs(a.tool_calls).map(tc => tc.timestamp));
  const hourlyActivity = bucketActivityByHour(allTcTimestamps);
  const currentHour = now.getHours();
  const busiestHour = computeBusiestHour(allTcTimestamps);
  const topTools = rankToolsToday(agents);

  // Fetch real cost from pricing API
  useEffect(() => {
    const fetchCost = async () => {
      try {
        const res = await fetch("/api/pricing/cost");
        if (!res.ok) return;
        const data = await res.json() as { daily_costs?: { date: string; cost: number }[] };
        const today = new Date().toISOString().slice(0, 10);
        setTodayEstCost(data.daily_costs?.find(d => d.date === today)?.cost ?? 0);
      } catch {}
    };
    fetchCost();
    const t = setInterval(fetchCost, 30000);
    return () => clearInterval(t);
  }, []);

  // Auto-expand CompletedStrip when all active agents finish and there's history to show.
  useEffect(() => {
    if (activeAgents.length === 0 && completedAgents.length > 0) {
      setCompletedOpen(true);
    }
  }, [activeAgents.length, completedAgents.length]);

  // Auto-open detail panel: poll every 500ms since agent_updated only fires on Pre/Post,
  // not while a tool is actively running — reactive-only would miss the 2s threshold.
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  useEffect(() => {
    const check = () => {
      const nowTs = new Date();
      const panel = detailPanelRef.current;

      // Clear dismissed IDs for any TCs that have since completed
      for (const agent of agentsRef.current) {
        for (const tc of parseTcs(agent.tool_calls)) {
          const key = tc.id ?? `${tc.tool}:${tc.timestamp}`;
          if (key && tc.status !== "running" && dismissedTcIdsRef.current.has(key)) {
            dismissedTcIdsRef.current.delete(key);
          }
        }
      }

      // Auto-close if the open TC is no longer running
      if (panel.activeToolCall && panel.openedBy === "auto") {
        const stillRunning = agentsRef.current.some(a =>
          parseTcs(a.tool_calls).some(tc => tc.id === panel.activeToolCall!.id && tc.status === "running")
        );
        if (!stillRunning) {
          setDetailPanelState({ activeToolCall: null, openedBy: null });
          return;
        }
      }

      // Auto-open: find first qualifying running TC that isn't dismissed and not already shown
      for (const agent of agentsRef.current) {
        const runningTc = parseTcs(agent.tool_calls).find(tc => tc.status === "running");
        const tcKey = runningTc?.id ?? `${runningTc?.tool}:${runningTc?.timestamp}`;
        if (
          runningTc &&
          shouldAutoOpen(runningTc, nowTs) &&
          !dismissedTcIdsRef.current.has(tcKey)
        ) {
          setDetailPanelState(prev => {
            if (prev.activeToolCall?.id === runningTc.id) return prev;
            return { activeToolCall: runningTc, openedBy: "auto" };
          });
          return;
        }
      }
    };
    const t = setInterval(check, 500);
    return () => clearInterval(t);
  }, []);

  function openDetailPanel(tc: SkaiToolCall, openedBy: "auto" | "click") {
    setDetailPanelState({ activeToolCall: tc, openedBy });
  }

  function handleCloseDetailPanel() {
    const tc = detailPanelRef.current.activeToolCall;
    if (tc) {
      const key = tc.id ?? `${tc.tool}:${tc.timestamp}`;
      if (key) dismissedTcIdsRef.current.add(key);
    }
    setDetailPanelState({ activeToolCall: null, openedBy: null });
  }

  const connLabel = connected
    ? `${stats?.ws_connections ?? 0} connected · live`
    : "disconnected";

  const loading = agents.length === 0 && !stats;

  return (
    <>
      <div className="bg"></div>
      <svg className="lines" viewBox="0 0 1200 940" preserveAspectRatio="none">
        <path d="M-50,700 Q300,600 600,680 T1250,620" stroke="oklch(100% 0 0 / 0.5)" strokeWidth="1" fill="none" />
        <path d="M-50,780 Q320,690 620,760 T1250,700" stroke="oklch(100% 0 0 / 0.35)" strokeWidth="1" fill="none" />
        <path d="M-50,60 Q400,140 750,40 T1250,100" stroke="oklch(100% 0 0 / 0.3)" strokeWidth="1" fill="none" />
        <circle cx="1080" cy="140" r="1.5" fill="oklch(100% 0 0 / 0.6)" />
        <circle cx="200" cy="200" r="1" fill="oklch(100% 0 0 / 0.4)" />
        <circle cx="950" cy="820" r="1.5" fill="oklch(100% 0 0 / 0.4)" />
      </svg>
      <div className="grain"></div>

      <div className="shell">
        <div className="plate topbar">
          <div className="brand">
            <div className="mark"></div>
            <span className="name">MI Dashboard</span>
            <span className="sub">agent operations</span>
          </div>
          <div className="statgrp">
            <div className="sessionusage">
              <div className="sessionusage-top">
                <span className="sessionusage-val">{fmtTokens(todayTotal)}</span>
                <span className="sessionusage-label">today</span>
              </div>
              <div className="sessionusage-bar">
                <div className="sessionusage-fill" style={{ width: `${sessionBarPct}%` }} />
              </div>
              <div className="sessionusage-sub">
                {sessionRawInput > 0
                  ? `${Math.round(sessionBarPct)}% of 200K ctx${currentMainAgent?.started_at ? ` · running ${computeRunningDuration(currentMainAgent.started_at, now)}` : ""}`
                  : "no active session"}
              </div>
            </div>
            <div className="statblock">
              <div className="statval">{skillsUsedToday}</div>
              <div className="statlabel">skills used</div>
            </div>
            <div className="statblock">
              <div className="statval">{filesTouchedToday.count}</div>
              <div className="statlabel">files touched</div>
            </div>
          </div>
          <div>
            <div className="clock">{clock}</div>
            <div className="date">{dateval}</div>
          </div>
          <div className={`pill${connected ? "" : " err"}`}>
            <div className="pdot"></div>
            <span>{connLabel}</span>
          </div>
        </div>

        <div className="plate timeline">
          <span className="timelabel">today</span>
          {hourlyActivity.map((active, hour) => (
            <div
              key={hour}
              className={`timetick${active ? " active" : ""}${hour === currentHour ? " now" : ""}`}
            />
          ))}
        </div>

        <div className="mainrow">
          <div className="board">
            {loading && (
              <div className="plate agentcard">
                <div className="skeleton">
                  <div className="skline" style={{ width: "60%" }}></div>
                  <div className="skline" style={{ width: "80%" }}></div>
                  <div className="skline" style={{ width: "40%" }}></div>
                </div>
              </div>
            )}
            {activeAgents.map(agent => (
              <ActiveCard
                key={agent.id}
                agent={agent}
                isPulsing={pulsing.has(agent.id)}
                allAgents={agents}
                freshTcIds={freshTcIds}
                openDetailPanel={openDetailPanel}
                now={now}
              />
            ))}
            <CompletedStrip
              agents={completedAgents}
              open={completedOpen}
              onToggle={() => setCompletedOpen(o => !o)}
              todayTotalTokens={todayTotal}
              todayEstCost={todayEstCost}
              busiestHour={busiestHour}
            />
          </div>

          {detailPanelState.activeToolCall && (
            <DetailPanel
              toolCall={detailPanelState.activeToolCall}
              onClose={handleCloseDetailPanel}
            />
          )}
        </div>

        <div className="plate metrics">
          <div className="metric">
            <span className="mlabel">Active agents</span>
            <span className="mvalue">{stats?.active_agents ?? "—"}</span>
          </div>
          <div className="metric">
            <span className="mlabel">Events today</span>
            <span className="mvalue">{stats ? fmtTokens(stats.events_today) : "—"}</span>
          </div>
          <div className="metric">
            <span className="mlabel">Total sessions</span>
            <span className="mvalue">{stats?.total_sessions ?? "—"}</span>
          </div>
          <div className="metric">
            <span className="mlabel">Active sessions</span>
            <span className="mvalue">{stats?.active_sessions ?? "—"}</span>
          </div>
          <div className="metric">
            <span className="mlabel">Total events</span>
            <span className="mvalue">{stats ? fmtTokens(stats.total_events) : "—"}</span>
          </div>
          <div className="metric" style={{ flex: 1.6 }}>
            <span className="mlabel">Most used tools</span>
            <div className="rankrow">
              {topTools.map(t => (
                <div className="rankitem" key={t.tool}>
                  <span className="rankname">{t.tool}</span>
                  <div className="rankbar"><div className="rankfill" style={{ width: `${t.pct}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="credit">created by Mohamed Ibrahim</div>
    </>
  );
}
