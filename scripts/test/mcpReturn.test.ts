// Run: npm run test:mcp-return  (Node's built-in test runner, no extra packages)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
const assigned: string[] = [];
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
};
(globalThis as any).window = { location: { search: "", assign: (u: string) => { assigned.push(u); } } };

const m = await import("../../src/services/mcpReturn.ts");
const GOOD = "https://mcp.tournmate.com/authorize?client_id=c&state=a%26b";

beforeEach(() => { store.clear(); assigned.length = 0; });

test("only the prod connect page's /authorize is accepted", () => {
  assert.ok(m.isAllowedMcpReturn(GOOD));
  for (const bad of [
    null, "", "not a url",
    "http://mcp.tournmate.com/authorize",
    "https://mcp.tournmate.com.evil.example/authorize",
    "https://evil.example/authorize",
    "https://mcp.tournmate.com:8443/authorize",
    "https://user:pw@mcp.tournmate.com/authorize",
    "https://mcp.tournmate.com/token",
    "https://tournmate-mcp-dev.web.app/authorize", // dev connect page is not allowed on the prod site
    "javascript:alert(1)",
  ]) assert.equal(m.isAllowedMcpReturn(bad), false, String(bad));
});

test("capture saves an allowed address and ignores others", () => {
  m.captureMcpReturn("?mcp_return=" + encodeURIComponent("https://evil.example/authorize"));
  assert.equal(m.pendingMcpReturn(), null);
  m.captureMcpReturn("?mode=signup&mcp_return=" + encodeURIComponent(GOOD));
  assert.equal(m.pendingMcpReturn(), GOOD);
});

test("saved address expires after an hour", () => {
  store.set("tournmate.mcpReturn", JSON.stringify({ url: GOOD, at: Date.now() - 61 * 60 * 1000 }));
  assert.equal(m.pendingMcpReturn(), null);
  assert.equal(store.size, 0);
});

test("return goes back once, with account_ready=1, and clears the saved address", () => {
  m.captureMcpReturn("?mcp_return=" + encodeURIComponent(GOOD));
  assert.equal(m.returnToMcp(), true);
  assert.equal(assigned.length, 1);
  const u = new URL(assigned[0]);
  assert.equal(u.host, "mcp.tournmate.com");
  assert.equal(u.searchParams.get("account_ready"), "1");
  assert.equal(u.searchParams.get("state"), "a&b");
  assert.equal(m.pendingMcpReturn(), null);
  assert.equal(m.returnToMcp(), true, "a second call while leaving is a no-op");
  assert.equal(assigned.length, 1);
});
