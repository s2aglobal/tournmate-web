import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { signInWithCustomToken } from "firebase/auth";
import { auth } from "../services/firebase";
import { useAuth } from "../hooks/useAuth";
import { needsEmailVerification } from "../services/auth";
import { callableErrorMessage } from "../services/functions";
import {
  appAccountHint, clearAppAccountHint, maskEmail, openBillingPortal, redeemWebHandoff, rememberAppAccountHint,
  rememberReturnPath, startCheckout, syncMyEntitlements, takeReturnPath, useBilling,
} from "../services/billing";

/*
 * /premium, /premium/success, /premium/canceled
 *
 * Shown only when config/billing.enabled is true (or the user is in
 * config/billing.pilotUids). Otherwise it says Premium isn't available yet.
 * Plans and prices come from config/billing.plans; the price shown is on
 * Stripe's page, so nothing here needs changing when prices change.
 */

function Loading() {
  return (
    <div className="loading-screen">
      <div className="spinner" />
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card" style={{ textAlign: "center" }}>{children}</div>
    </div>
  );
}

/** Signed in + verified + profile, else to login (and back here after). */
function usePremiumGate(): "loading" | "login" | "verify" | "profile" | "ok" {
  const { user, player, loading, playerLoading } = useAuth();
  if (loading || playerLoading) return "loading";
  if (!user) return "login";
  if (needsEmailVerification(user)) return "verify";
  if (!player) return "profile";
  return "ok";
}

function GateRedirect({ gate }: { gate: ReturnType<typeof usePremiumGate> }) {
  if (gate === "loading") return <Loading />;
  if (gate === "login") {
    rememberReturnPath("/premium");
    return <Navigate to="/login" replace />;
  }
  if (gate === "verify") return <Navigate to="/verify-email" replace />;
  return <Navigate to="/profile-setup" replace />;
}

function formatDate(d: Date | null): string {
  return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
}

/**
 * Handles ?handoff=<code>&account=<hint> from the app, then renders the page.
 * The code is removed from the address bar whatever happens.
 */
export default function PremiumPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const code = new URLSearchParams(location.search).get("handoff");
  const [pending, setPending] = useState(!!code);
  const [handoffError, setHandoffError] = useState("");
  // StrictMode runs effects twice in dev; a code can only be redeemed once.
  const started = useRef<string | null>(null);

  useEffect(() => {
    if (!code || started.current === code) return;
    started.current = code;
    setPending(true);
    rememberAppAccountHint(new URLSearchParams(location.search).get("account"));
    // Strip the code from the address bar first, so it never stays in history.
    navigate("/premium", { replace: true });
    redeemWebHandoff(code)
      .then((token) => signInWithCustomToken(auth, token))
      .then(() => clearAppAccountHint())
      .catch(() => setHandoffError("That link from the app has expired. Please sign in to continue."))
      .finally(() => setPending(false));
  }, [code, location.search, navigate]);

  if (code || pending) return <Loading />;
  return <PremiumContent handoffError={handoffError} />;
}

function PremiumContent({ handoffError }: { handoffError: string }) {
  const gate = usePremiumGate();
  const { user } = useAuth();
  const billing = useBilling(user?.uid ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Landed here signed in: forget the "come back to /premium after login" note.
  useEffect(() => { if (gate === "ok") takeReturnPath(); }, [gate]);

  if (gate === "login" && handoffError) {
    return (
      <Card>
        <h1>TournMate Premium</h1>
        <div className="alert error" role="alert">{handoffError}</div>
        <Link
          className="btn-primary"
          to="/login"
          onClick={() => rememberReturnPath("/premium")}
          style={{ display: "inline-block", textDecoration: "none" }}
        >
          Sign in
        </Link>
      </Card>
    );
  }
  if (gate !== "ok") return <GateRedirect gate={gate} />;
  if (billing.loading) return <Loading />;

  if (!billing.live) {
    return (
      <Card>
        <h1>TournMate Premium</h1>
        <p className="auth-subtitle">Premium isn't available yet. Everything in TournMate is free for now.</p>
        <Link className="btn-primary" to="/dashboard" style={{ display: "inline-block", textDecoration: "none" }}>Back</Link>
      </Card>
    );
  }

  const premium = billing.isEntitled("premium");
  const ent = billing.entitlements;
  const appHint = appAccountHint();
  const webAccount = maskEmail(user?.email);
  const mismatch = appHint && webAccount && appHint !== webAccount
    ? `You're signed in as ${webAccount}, but the app is signed in as ${appHint}. Premium will go to ${webAccount}.`
    : "";

  async function checkout(planId: string) {
    setError("");
    setBusy(planId);
    try {
      window.location.assign(await startCheckout(planId));
    } catch (err) {
      setError(callableErrorMessage(err, "Couldn't start checkout. Please try again."));
      setBusy(null);
    }
  }

  async function manage() {
    setError("");
    setBusy("portal");
    try {
      window.location.assign(await openBillingPortal());
    } catch (err) {
      setError(callableErrorMessage(err, "Couldn't open your subscription. Please try again."));
      setBusy(null);
    }
  }

  return (
    <Card>
      <h1>TournMate Premium</h1>
      {premium ? (
        <>
          <p className="auth-subtitle">You have Premium. Thanks for supporting TournMate!</p>
          {ent.currentPeriodEnd && (
            <p style={{ fontSize: "0.9rem", color: "var(--gray-500)", marginBottom: 16 }}>
              {ent.cancelAtPeriodEnd ? "Ends" : "Renews"} on {formatDate(ent.currentPeriodEnd)}
              {ent.status === "past_due" ? " · there's a problem with your card" : ""}
            </p>
          )}
        </>
      ) : (
        <p className="auth-subtitle">Choose a plan. You'll pay securely on Stripe and can cancel any time.</p>
      )}

      {mismatch && <div className="alert error" role="alert">{mismatch}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}

      {!premium && billing.config.plans.length === 0 && (
        <p style={{ color: "var(--gray-500)" }}>No plans are available right now.</p>
      )}

      {!premium && billing.config.plans.map((plan) => (
        <button
          key={plan.id}
          className="btn-primary"
          style={{ marginBottom: 12 }}
          disabled={busy !== null}
          onClick={() => checkout(plan.id)}
        >
          {busy === plan.id ? "Opening checkout…" : plan.label}
        </button>
      ))}

      {ent.hasStripeCustomer && (
        <button type="button" className="btn-text" disabled={busy !== null} onClick={manage}>
          {busy === "portal" ? "Opening…" : "Manage subscription"}
        </button>
      )}
    </Card>
  );
}

export function PremiumSuccessPage() {
  const gate = usePremiumGate();
  const { user } = useAuth();
  const billing = useBilling(user?.uid ?? null);
  const location = useLocation();
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (gate !== "ok" || synced) return;
    setSynced(true);
    // The webhook normally beats the redirect; this just makes sure.
    syncMyEntitlements().catch(() => {});
  }, [gate, synced, location.key]);

  if (gate !== "ok") return <GateRedirect gate={gate} />;
  const premium = billing.isEntitled("premium");
  return (
    <Card>
      <h1>{premium ? "You're all set!" : "Finishing up…"}</h1>
      <p className="auth-subtitle">
        {premium
          ? "Premium is active on your account. Open the TournMate app and sign in with this account to use it."
          : "Payment received. Your Premium access will show here in a moment."}
      </p>
      {!premium && <div className="spinner" style={{ margin: "0 auto 16px" }} />}
      <Link className="btn-primary" to="/premium" style={{ display: "inline-block", textDecoration: "none" }}>Done</Link>
    </Card>
  );
}

export function PremiumCanceledPage() {
  return (
    <Card>
      <h1>Checkout canceled</h1>
      <p className="auth-subtitle">No charge was made. You can come back any time.</p>
      <Link className="btn-primary" to="/premium" style={{ display: "inline-block", textDecoration: "none" }}>Back to Premium</Link>
    </Card>
  );
}
