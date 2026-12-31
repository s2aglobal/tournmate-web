import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { needsEmailVerification, signOut } from "./services/auth";
import Navbar from "./components/layout/Navbar";
import Footer from "./components/layout/Footer";
import LandingPage from "./pages/LandingPage";
import TermsPage from "./pages/TermsPage";
import PrivacyPage from "./pages/PrivacyPage";
import CommunityGuidelinesPage from "./pages/CommunityGuidelinesPage";
import LoginPage from "./pages/LoginPage";
import EmailVerificationPage from "./pages/EmailVerificationPage";
import ProfileSetupPage from "./pages/ProfileSetupPage";
import DashboardPage from "./pages/DashboardPage";
import ProfilePage from "./pages/ProfilePage";
import InvitePage from "./pages/InvitePage";
import PremiumPage, { PremiumCanceledPage, PremiumSuccessPage } from "./pages/PremiumPage";
import { peekReturnPath } from "./services/billing";
import { useState, type ReactNode } from "react";
import { captureMcpReturn, pendingMcpReturn, returnToMcp } from "./services/mcpReturn";

function LoadingScreen() {
  return (
    <div className="loading-screen">
      <div className="spinner" />
    </div>
  );
}

/** Requires signed-in user. Redirects unverified email users to verification page (prod only). */
function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (needsEmailVerification(user)) return <Navigate to="/verify-email" replace />;
  return <>{children}</>;
}

/** Requires signed-in user + player profile. */
function ProfileGate({ children }: { children: ReactNode }) {
  const { user, player, loading, playerLoading } = useAuth();
  if (loading || playerLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (needsEmailVerification(user)) return <Navigate to="/verify-email" replace />;
  if (!player) return <Navigate to="/profile-setup" replace />;
  return <>{children}</>;
}

/**
 * Already signed in here and came from the AI-assistant connect page. Don't send
 * them back automatically: this browser may be signed in to a different account
 * than the one they used on the connect page, which would just loop.
 */
function McpContinue() {
  const { user, player } = useAuth();
  const [busy, setBusy] = useState(false);
  async function switchAccount() {
    setBusy(true);
    await signOut().catch(() => {});
    setBusy(false);
  }
  return (
    <div className="auth-page">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <h1>Connect your AI assistant</h1>
        <p className="auth-subtitle">You're signed in to TournMate as</p>
        <p style={{ fontWeight: 700, color: "var(--dark-navy)", fontSize: "1.05rem", marginBottom: 8 }}>
          {player?.name || user?.email || "your account"}
        </p>
        {player?.name && user?.email && (
          <p style={{ fontSize: "0.9rem", color: "var(--gray-500)", marginBottom: 8 }}>{user.email}</p>
        )}
        <p style={{ fontSize: "0.9rem", color: "var(--gray-500)", margin: "16px 0 24px", lineHeight: 1.6 }}>
          Use the same account on the connect page to finish connecting.
        </p>
        <button className="btn-primary" style={{ marginBottom: 12 }} onClick={() => { returnToMcp(); }}>
          Continue connecting
        </button>
        <button type="button" className="btn-text" disabled={busy} onClick={switchAccount}>
          Use a different account
        </button>
      </div>
    </div>
  );
}

/** Redirect already-authenticated users away from login. */
function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { user, player, loading, playerLoading } = useAuth();
  if (loading || playerLoading) return <LoadingScreen />;
  if (user && needsEmailVerification(user)) return <Navigate to="/verify-email" replace />;
  // Already has a full profile and came from the AI-assistant connect page: offer to go back.
  if (user && player && pendingMcpReturn()) return <McpContinue />;
  // Came from /premium (e.g. the app's "Get Premium" link): go back there.
  if (user && player && peekReturnPath()) return <Navigate to={peekReturnPath() ?? "/dashboard"} replace />;
  if (user && player) return <Navigate to="/dashboard" replace />;
  if (user && !player) return <Navigate to="/profile-setup" replace />;
  return <>{children}</>;
}

/** Verification page: requires signed-in but unverified user. */
function VerificationRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (!needsEmailVerification(user)) return <Navigate to="/profile-setup" replace />;
  return <>{children}</>;
}

/**
 * /mcp/ is a static page in public/mcp/. GitHub Pages serves it directly, but
 * the dev server and any path the static host misses fall through to the SPA,
 * so send those to the static file instead of showing "not found".
 */
function StaticPage({ path }: { path: string }) {
  window.location.replace(path);
  return <LoadingScreen />;
}

function AppRoutes() {
  const { loading } = useAuth();
  // Remember the AI-assistant connect page if we were sent here from it
  // (runs once, before any route renders).
  useState(() => { captureMcpReturn(); return true; });
  if (loading) return <LoadingScreen />;

  return (
    <>
      <Navbar />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/privacy.html" element={<PrivacyPage />} />
        <Route path="/terms.html" element={<TermsPage />} />
        <Route path="/community-guidelines" element={<CommunityGuidelinesPage />} />
        <Route path="/community-guidelines.html" element={<CommunityGuidelinesPage />} />
        <Route path="/invite/:code" element={<InvitePage />} />
        <Route path="/mcp" element={<StaticPage path="/mcp/index.html" />} />
        <Route
          path="/login"
          element={
            <RedirectIfAuthenticated>
              <LoginPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/verify-email"
          element={
            <VerificationRoute>
              <EmailVerificationPage />
            </VerificationRoute>
          }
        />
        <Route
          path="/profile-setup"
          element={
            <ProtectedRoute>
              <ProfileSetupPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard"
          element={
            <ProfileGate>
              <DashboardPage />
            </ProfileGate>
          }
        />
        <Route
          path="/profile"
          element={
            <ProfileGate>
              <ProfilePage />
            </ProfileGate>
          }
        />
        <Route path="/premium" element={<PremiumPage />} />
        <Route path="/premium/success" element={<PremiumSuccessPage />} />
        <Route path="/premium/canceled" element={<PremiumCanceledPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Footer />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
