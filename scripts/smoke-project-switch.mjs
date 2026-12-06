/**
 * Pure-parser smoke for sticky project switch commands (no DB).
 * Run: node scripts/smoke-project-switch.mjs
 */
import assert from "node:assert/strict";

function parseProjectSwitchCommand(text) {
  if (!text) return null;
  const trimmed = text.trim();
  const match = /^轉\s*#\s*(.+)$/u.exec(trimmed);
  if (!match) return null;
  const raw = match[1].trim();
  if (!raw) return null;
  const listAliases = new Set(["列表", "list", "ls", "?"]);
  if (listAliases.has(raw.toLowerCase()) || listAliases.has(raw)) {
    return { type: "list" };
  }
  return { type: "code", code: raw };
}

assert.deepEqual(parseProjectSwitchCommand("轉#SK11"), {
  type: "code",
  code: "SK11",
});
assert.deepEqual(parseProjectSwitchCommand("轉 # demo-a"), {
  type: "code",
  code: "demo-a",
});
assert.deepEqual(parseProjectSwitchCommand("轉#列表"), { type: "list" });
assert.deepEqual(parseProjectSwitchCommand("轉#list"), { type: "list" });
assert.deepEqual(parseProjectSwitchCommand("轉#LS"), { type: "list" });
assert.equal(parseProjectSwitchCommand("hello"), null);
assert.equal(parseProjectSwitchCommand("轉#"), null);

console.log(JSON.stringify({ ok: true, smoke: "project-switch-parse" }));
