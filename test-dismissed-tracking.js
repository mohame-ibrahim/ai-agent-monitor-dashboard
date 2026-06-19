"use strict";

// Standalone test for the dismissed-tracking logic in MIDashboard.tsx.
// Mirrors the exact logic from the 500ms check() interval — no browser, no React, no hooks.

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    process.stdout.write(`  ✓ ${label}\n`);
    passed++;
  } else {
    process.stdout.write(`  ✗ FAIL: ${label}\n`);
    failed++;
  }
}

// ── Extracted logic ────────────────────────────────────────────────────────────

function shouldAutoOpen(tc, now) {
  if (tc.status !== "running") return false;
  if (!tc.timestamp) return false;
  return (now.getTime() - new Date(tc.timestamp).getTime()) / 1000 > 2;
}

function tcKey(tc) {
  return tc.id ?? `${tc.tool}:${tc.timestamp}`;
}

function simulateCheck(agents, dismissed, panel, nowTs) {
  // 1. Clear dismissed IDs for TCs that have completed
  for (const agent of agents) {
    for (const tc of agent.tool_calls) {
      const key = tcKey(tc);
      if (key && tc.status !== "running" && dismissed.has(key)) {
        dismissed.delete(key);
      }
    }
  }

  // 2. Auto-close if the open TC is no longer running
  if (panel.activeToolCall && panel.openedBy === "auto") {
    const stillRunning = agents.some(a =>
      a.tool_calls.some(tc => tc.id === panel.activeToolCall.id && tc.status === "running")
    );
    if (!stillRunning) {
      panel.activeToolCall = null;
      panel.openedBy = null;
      return;
    }
  }

  // 3. Auto-open: first qualifying running TC not dismissed and not already shown
  for (const agent of agents) {
    const runningTc = agent.tool_calls.find(tc => tc.status === "running");
    const key = runningTc?.id ?? `${runningTc?.tool}:${runningTc?.timestamp}`;
    if (runningTc && shouldAutoOpen(runningTc, nowTs) && !dismissed.has(key)) {
      if (panel.activeToolCall?.id !== runningTc.id) {
        panel.activeToolCall = runningTc;
        panel.openedBy = "auto";
      }
      return;
    }
  }
}

function handleClose(panel, dismissed) {
  const tc = panel.activeToolCall;
  if (tc) {
    const key = tc.id ?? `${tc.tool}:${tc.timestamp}`;
    if (key) dismissed.add(key);
  }
  panel.activeToolCall = null;
  panel.openedBy = null;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeTc(overrides) {
  return {
    id: "tc-001",
    tool: "Bash",
    timestamp: new Date(Date.now() - 5000).toISOString(), // 5s old → qualifies
    status: "running",
    raw_detail: "echo hello",
    ...overrides,
  };
}

function makeAgent(tcs) {
  return { id: "agent-main", tool_calls: tcs };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

process.stdout.write("\nDismissed-tracking logic tests\n\n");

// Test 1: panel auto-opens for a qualifying running TC
{
  process.stdout.write("1. Auto-open for qualifying TC\n");
  const tc = makeTc();
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: null, openedBy: null };
  const now = new Date();

  simulateCheck(agents, dismissed, panel, now);

  assert(panel.activeToolCall?.id === "tc-001", "panel opens");
  assert(panel.openedBy === "auto", "openedBy is 'auto'");
  assert(dismissed.size === 0, "dismissed set still empty");
}

// Test 2: after close, TC stays dismissed while status remains 'running'
{
  process.stdout.write("\n2. Stays dismissed while still running\n");
  const tc = makeTc();
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: tc, openedBy: "auto" };

  handleClose(panel, dismissed);
  assert(panel.activeToolCall === null, "panel closed");
  assert(dismissed.has("tc-001"), "key in dismissed set");

  // Simulate multiple check() ticks — tc still running
  const now = new Date();
  for (let i = 0; i < 5; i++) {
    simulateCheck(agents, dismissed, panel, now);
  }
  assert(panel.activeToolCall === null, "panel stays closed after 5 ticks");
  assert(dismissed.has("tc-001"), "key still in dismissed set");
}

// Test 3: dismissed entry clears once TC completes; panel can reopen if new TC arrives
{
  process.stdout.write("\n3. Dismissed clears when TC completes\n");
  const tc = makeTc();
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: tc, openedBy: "auto" };

  handleClose(panel, dismissed);
  assert(dismissed.has("tc-001"), "dismissed before completion");

  // TC transitions to completed
  tc.status = "completed";
  simulateCheck(agents, dismissed, panel, new Date());

  assert(!dismissed.has("tc-001"), "dismissed cleared after TC completes");
  assert(panel.activeToolCall === null, "panel stays closed (no new running TC)");
}

// Test 4: after dismissal clears, a NEW running TC auto-opens
{
  process.stdout.write("\n4. New TC auto-opens after dismissed entry clears\n");
  const tc1 = makeTc({ id: "tc-001", status: "completed" });
  const tc2 = makeTc({ id: "tc-002", tool: "Read", timestamp: new Date(Date.now() - 5000).toISOString() });
  const agents = [makeAgent([tc1, tc2])];
  const dismissed = new Set(["tc-001"]);
  const panel = { activeToolCall: null, openedBy: null };

  simulateCheck(agents, dismissed, panel, new Date());

  // tc1 completed → dismissed clears; tc2 is running → should open
  assert(!dismissed.has("tc-001"), "old dismissed entry cleared");
  assert(panel.activeToolCall?.id === "tc-002", "new TC opened");
}

// Test 5: null ID TC — composite key used instead
{
  process.stdout.write("\n5. Null ID TC uses composite key\n");
  const tc = makeTc({ id: null });
  const expectedKey = `Bash:${tc.timestamp}`;
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: tc, openedBy: "auto" };

  handleClose(panel, dismissed);
  assert(dismissed.has(expectedKey), `composite key '${expectedKey}' in dismissed`);
  assert(!dismissed.has(""), "empty string not added");

  // Still running → stays dismissed
  simulateCheck(agents, dismissed, panel, new Date());
  assert(panel.activeToolCall === null, "null-ID TC stays dismissed while running");

  // Completes → dismissed clears
  tc.status = "completed";
  simulateCheck(agents, dismissed, panel, new Date());
  assert(!dismissed.has(expectedKey), "composite key cleared after completion");
}

// Test 6: TC younger than 2s does not auto-open (shouldAutoOpen threshold)
{
  process.stdout.write("\n6. TC younger than 2s does not auto-open\n");
  const tc = makeTc({ timestamp: new Date(Date.now() - 1000).toISOString() }); // 1s old
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: null, openedBy: null };

  simulateCheck(agents, dismissed, panel, new Date());
  assert(panel.activeToolCall === null, "panel stays closed for <2s TC");
}

// Test 7: auto-close fires when running TC leaves running state
{
  process.stdout.write("\n7. Auto-close when TC stops running\n");
  const tc = makeTc();
  const agents = [makeAgent([tc])];
  const dismissed = new Set();
  const panel = { activeToolCall: tc, openedBy: "auto" };

  tc.status = "completed";
  simulateCheck(agents, dismissed, panel, new Date());
  assert(panel.activeToolCall === null, "panel auto-closed");
  assert(dismissed.size === 0, "no dismissed entry added by auto-close");
}

// ── Summary ────────────────────────────────────────────────────────────────────

process.stdout.write(`\n${passed + failed} tests: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
