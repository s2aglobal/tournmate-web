/**
 * Hand-off back to the TournMate MCP connect page (mcp.tournmate.com).
 *
 * When someone without a TournMate account starts connecting an AI assistant,
 * the connect page sends them here with ?mcp_return=<connect page URL>. They
 * sign up and finish profile setup as usual (email check + 13+ date of birth),
 * then we send them back to finish connecting.
 *
 * Only the TournMate connect page of the same project is accepted as a return
 * address, so this can never be used to bounce people to another site.
 */
const KEY = "tournmate.mcpReturn";
const MAX_AGE_MS = 60 * 60 * 1000; // 1 hour
const PROD_MCP_HOSTS = ["mcp.tournmate.com"];
const DEV_MCP_HOSTS = ["tournmate-mcp-dev.web.app"];

/**
 * Connect pages this build may send people back to: only the MCP server of the
 * same Firebase project (dev site to dev connect page, prod to prod). Override
 * with VITE_MCP_RETURN_HOSTS (comma-separated) if the dev MCP host changes.
 */
function allowedHosts(): Set<string> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const fromEnv = (env.VITE_MCP_RETURN_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (fromEnv.length) return new Set(fromEnv);
  return new Set(env.VITE_FIREBASE_PROJECT_ID === "tournmate-dev" ? DEV_MCP_HOSTS : PROD_MCP_HOSTS);
}

export function isAllowedMcpReturn(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && allowedHosts().has(u.hostname) && !u.port &&
      !u.username && !u.password && u.pathname === "/authorize";
  } catch {
    return false;
  }
}

/** Save ?mcp_return from the current URL, if present and allowed. */
export function captureMcpReturn(search: string = window.location.search): void {
  const raw = new URLSearchParams(search).get("mcp_return");
  if (!isAllowedMcpReturn(raw)) return;
  try {
    // localStorage, not sessionStorage: the email-verification link may open a new tab.
    localStorage.setItem(KEY, JSON.stringify({ url: raw, at: Date.now() }));
  } catch { /* storage blocked: the hand-off just won't happen */ }
}

/** The saved connect page address, if still fresh and allowed. */
export function pendingMcpReturn(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { url?: string; at?: number } | null;
    if (!saved || typeof saved.at !== "number" || Date.now() - saved.at > MAX_AGE_MS || !isAllowedMcpReturn(saved.url)) {
      localStorage.removeItem(KEY);
      return null;
    }
    return saved.url;
  } catch {
    return null;
  }
}

export function clearMcpReturn(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Go back to the connect page (once). Returns false if there is nowhere to go. */
let leaving = false;

export function returnToMcp(): boolean {
  if (leaving) return true; // already navigating (React may run effects twice)
  const url = pendingMcpReturn();
  if (!url) return false;
  clearMcpReturn();
  const u = new URL(url);
  u.searchParams.set("account_ready", "1");
  leaving = true;
  window.location.assign(u.toString());
  return true;
}
