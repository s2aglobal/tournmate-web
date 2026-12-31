import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import app, { db } from "./firebase";

/*
 * Premium / paywall plumbing for the website. Everything is driven by the
 * public `config/billing` doc and is OFF when the doc or a field is missing.
 * Payment happens on Stripe's hosted Checkout page; this file never sees a
 * card number or a Stripe key.
 *
 *   config/billing.enabled        master switch (or pilotUids for testing)
 *   config/billing.plans          { planId: { stripePriceId, entitlements[], label, interval, active, sort } }
 *   config/billing.bundles        { "plan:organizer_pro": ["feature:recurring_sessions", ...] }
 *   config/billing.limits         usage limits (enforced by the server; see setup doc)
 *   config/billing.gates          { "feature:x" | "sport:y": { enabled, anyOf[] } }
 *   entitlements/{uid}.keys       what this user has unlocked (server-written, owner-read)
 *
 * Nothing on the site is paywalled yet. To gate something later:
 *   const billing = useBilling(user?.uid ?? null);
 *   if (!billing.canAccess("feature:partner_search")) -> show upgrade prompt
 */

const functions = getFunctions(app, "us-central1");

export interface PlanInfo {
  id: string;
  label: string;
  interval: string | null;
  sort: number;
}

export interface GateInfo {
  enabled: boolean;
  anyOf: string[];
}

export interface BillingConfig {
  enabled: boolean;
  pilotUids: string[];
  plans: PlanInfo[];
  /** A key that stands for more keys, e.g. "plan:player_plus" -> ["feature:stats_history"]. */
  bundles: Record<string, string[]>;
  gates: Record<string, GateInfo>;
}

export interface Entitlements {
  keys: string[];
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  hasStripeCustomer: boolean;
}

export const BILLING_OFF: BillingConfig = { enabled: false, pilotUids: [], plans: [], bundles: {}, gates: {} };
export const NO_ENTITLEMENTS: Entitlements = {
  keys: [], status: "none", currentPeriodEnd: null, cancelAtPeriodEnd: false, hasStripeCustomer: false,
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function parseBillingConfig(d: Record<string, unknown> | undefined): BillingConfig {
  if (!d) return BILLING_OFF;
  const plansRaw = d.plans && typeof d.plans === "object" ? (d.plans as Record<string, Record<string, unknown>>) : {};
  const plans: PlanInfo[] = Object.entries(plansRaw)
    .filter(([, p]) => p && typeof p.stripePriceId === "string" && p.active !== false)
    .map(([id, p]) => ({
      id,
      label: typeof p.label === "string" ? p.label : id,
      interval: typeof p.interval === "string" ? p.interval : null,
      sort: typeof p.sort === "number" ? p.sort : 0,
    }))
    .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
  const gatesRaw = d.gates && typeof d.gates === "object" ? (d.gates as Record<string, Record<string, unknown>>) : {};
  const gates: Record<string, GateInfo> = {};
  for (const [key, g] of Object.entries(gatesRaw)) {
    if (!g) continue;
    const anyOf = strings(g.anyOf);
    gates[key] = { enabled: g.enabled === true, anyOf: anyOf.length ? anyOf : [key] };
  }
  const bundlesRaw = d.bundles && typeof d.bundles === "object" ? (d.bundles as Record<string, unknown>) : {};
  const bundles: Record<string, string[]> = {};
  for (const [key, v] of Object.entries(bundlesRaw)) bundles[key] = strings(v);
  return { enabled: d.enabled === true, pilotUids: strings(d.pilotUids), plans, bundles, gates };
}

/** Adds every key the bundles imply (nested allowed, cycles ignored). Same as the server. */
export function expandKeys(cfg: BillingConfig, keys: string[]): string[] {
  const out = new Set<string>();
  const stack = [...keys];
  while (stack.length) {
    const k = stack.pop()!;
    if (out.has(k)) continue;
    out.add(k);
    for (const child of cfg.bundles[k] ?? []) if (!out.has(child)) stack.push(child);
  }
  return [...out];
}

export function billingLiveFor(cfg: BillingConfig, uid: string | null): boolean {
  return cfg.enabled || (!!uid && cfg.pilotUids.includes(uid));
}

/** True when the user may use what `key` guards (billing off, gate off/missing, or entitled). */
export function canAccessWith(cfg: BillingConfig, uid: string | null, keys: string[], key: string): boolean {
  if (!billingLiveFor(cfg, uid)) return true;
  const gate = cfg.gates[key];
  if (!gate || !gate.enabled) return true;
  const all = expandKeys(cfg, keys);
  return gate.anyOf.some((k) => all.includes(k));
}

export interface BillingState {
  loading: boolean;
  config: BillingConfig;
  entitlements: Entitlements;
  /** Billing (premium page, checkout) is switched on for this user. */
  live: boolean;
  /** The user holds `key` (bought or granted). */
  isEntitled: (key: string) => boolean;
  /** The user may use what `key` guards. Always true while billing or that gate is off. */
  canAccess: (key: string) => boolean;
}

/** Live billing config + the signed-in user's entitlements. Clears on sign-out. */
export function useBilling(uid: string | null): BillingState {
  const [config, setConfig] = useState<BillingConfig>(BILLING_OFF);
  const [entitlements, setEntitlements] = useState<Entitlements>(NO_ENTITLEMENTS);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [entLoaded, setEntLoaded] = useState(false);

  useEffect(() => onSnapshot(
    doc(db, "config", "billing"),
    (snap) => { setConfig(parseBillingConfig(snap.exists() ? snap.data() : undefined)); setConfigLoaded(true); },
    () => { setConfig(BILLING_OFF); setConfigLoaded(true); },
  ), []);

  useEffect(() => {
    setEntitlements(NO_ENTITLEMENTS);
    if (!uid) { setEntLoaded(true); return; }
    setEntLoaded(false);
    return onSnapshot(
      doc(db, "entitlements", uid),
      (snap) => {
        const d = snap.data();
        setEntitlements(d ? {
          keys: strings(d.keys),
          status: typeof d.status === "string" ? d.status : "none",
          currentPeriodEnd: d.currentPeriodEnd?.toDate ? d.currentPeriodEnd.toDate() : null,
          cancelAtPeriodEnd: d.cancelAtPeriodEnd === true,
          hasStripeCustomer: d.hasStripeCustomer === true,
        } : NO_ENTITLEMENTS);
        setEntLoaded(true);
      },
      () => { setEntitlements(NO_ENTITLEMENTS); setEntLoaded(true); },
    );
  }, [uid]);

  return {
    loading: !configLoaded || !entLoaded,
    config,
    entitlements,
    live: billingLiveFor(config, uid),
    isEntitled: (key) => expandKeys(config, entitlements.keys).includes(key),
    canAccess: (key) => canAccessWith(config, uid, entitlements.keys, key),
  };
}

/** Starts Stripe Checkout for a plan in config/billing.plans and returns the hosted page URL. */
export async function startCheckout(planId: string): Promise<string> {
  const fn = httpsCallable<{ planId: string }, { url: string }>(functions, "createCheckoutSession");
  return (await fn({ planId })).data.url;
}

/** Stripe's hosted page to change plan, update the card or cancel. */
export async function openBillingPortal(): Promise<string> {
  const fn = httpsCallable<Record<string, never>, { url: string }>(functions, "createBillingPortalSession");
  return (await fn({})).data.url;
}

/** Asks the server to re-read the subscription from Stripe (success page). */
export async function syncMyEntitlements(): Promise<string[]> {
  const fn = httpsCallable<Record<string, never>, { keys: string[] }>(functions, "syncMyEntitlements");
  return (await fn({})).data.keys;
}

// ── Return to /premium after signing in ─────────────────────────────────
const RETURN_KEY = "tm_return_after_login";
const ALLOWED_RETURNS = ["/premium"];

export function rememberReturnPath(path: string): void {
  try { if (ALLOWED_RETURNS.includes(path)) sessionStorage.setItem(RETURN_KEY, path); } catch { /* private mode */ }
}

/** The remembered path (once), only if it's on the allowlist. */
export function takeReturnPath(): string | null {
  try {
    const p = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return p && ALLOWED_RETURNS.includes(p) ? p : null;
  } catch {
    return null;
  }
}

export function peekReturnPath(): string | null {
  try {
    const p = sessionStorage.getItem(RETURN_KEY);
    return p && ALLOWED_RETURNS.includes(p) ? p : null;
  } catch {
    return null;
  }
}

// ── One-time sign-in hand-off from the app ──────────────────────────────
//
// The app opens /premium?handoff=<code>&account=<masked email>. We trade the
// code for a custom token (single use, 2 minutes), sign in as that account,
// and strip the code from the URL. If the code is missing or expired we fall
// back to normal sign-in and, if the browser ends up on a different account
// than the app, show a warning using the masked hint.

const HINT_KEY = "tm_app_account_hint";
const HINT_PATTERN = /^[a-z0-9._%+\-*]{1,64}@[a-z0-9.\-]{1,255}$/;

/** Same masking as the server (services/webHandoff.ts maskEmail). */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes("@")) return null;
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!local || !domain) return null;
  const masked = local.length <= 2
    ? `${local[0]}*`
    : `${local[0]}${"*".repeat(Math.min(local.length - 2, 6))}${local[local.length - 1]}`;
  return `${masked}@${domain}`.toLowerCase();
}

export function rememberAppAccountHint(hint: string | null): void {
  try {
    if (hint && HINT_PATTERN.test(hint)) sessionStorage.setItem(HINT_KEY, hint);
  } catch { /* private mode */ }
}

export function appAccountHint(): string | null {
  try {
    const h = sessionStorage.getItem(HINT_KEY);
    return h && HINT_PATTERN.test(h) ? h : null;
  } catch {
    return null;
  }
}

export function clearAppAccountHint(): void {
  try { sessionStorage.removeItem(HINT_KEY); } catch { /* private mode */ }
}

/** Trades a hand-off code for a custom token. Throws if expired/used. */
export async function redeemWebHandoff(code: string): Promise<string> {
  const fn = httpsCallable<{ code: string }, { token: string }>(functions, "redeemWebHandoff");
  return (await fn({ code })).data.token;
}
