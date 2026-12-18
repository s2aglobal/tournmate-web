import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import StoreButtons from "../components/shared/StoreButtons";
import PlayerAvatar from "../components/shared/PlayerAvatar";
import { useSiteConfig, sportName } from "../services/siteConfig";
import {
  previewInvite,
  normalizeInviteCode,
  formatInviteCode,
  callableErrorReason,
  inviteErrorMessage,
  INVITE_ERROR_MESSAGES,
  type InvitePreview,
} from "../services/functions";

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; preview: InvitePreview }
  | { kind: "error"; reason: string | null; message: string };

/** Play Store link that hands the code to the app through the Install Referrer. */
function playUrlWithReferrer(url: string | null, code: string): string | null {
  if (!url) return null;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}referrer=${encodeURIComponent(`invite=${code}`)}`;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ") : s;
}

function statusNotice(p: InvitePreview): string | null {
  switch (p.status) {
    case "cancelled":
      return "The host cancelled this session.";
    case "started":
      return "This session has already started.";
    case "completed":
      return "This session has finished.";
    default:
      return null;
  }
}

function spotsText(p: InvitePreview): string {
  if (p.spotsLeft > 0) return `${p.spotsLeft} of ${p.capacity} spot${p.capacity === 1 ? "" : "s"} left`;
  return p.waitlistCount > 0 ? `Full · ${p.waitlistCount} waiting` : "Full · join the waitlist";
}

/** `/invite/:code`: public preview of a private Open Play session. */
export default function InvitePage() {
  const { code: rawCode = "" } = useParams();
  const code = normalizeInviteCode(rawCode);
  const config = useSiteConfig();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    if (!code) {
      setState({ kind: "error", reason: "INVITE_INVALID", message: INVITE_ERROR_MESSAGES.INVITE_INVALID });
      return;
    }
    previewInvite(code)
      .then((preview) => !cancelled && setState({ kind: "ok", preview }))
      .catch((err) => {
        if (cancelled) return;
        setState({ kind: "error", reason: callableErrorReason(err), message: inviteErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  useEffect(() => {
    document.title = "You're invited · TournMate";
  }, []);

  async function copyCode() {
    const text = formatInviteCode(code);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement("textarea");
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  if (state.kind === "loading") {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (state.kind === "error") {
    const linkDead = state.reason === "INVITE_INVALID" || state.reason === "INVITE_RESET";
    return (
      <div className="auth-page">
        <div className="auth-card invite-card" style={{ textAlign: "center" }}>
          <div className="invite-emoji" aria-hidden="true">🔒</div>
          <h1>{state.reason === "INVITE_RESET" ? "Invite link reset" : linkDead ? "Invite not found" : "Something went wrong"}</h1>
          <p className="auth-subtitle">{state.message}</p>
          {!linkDead && (
            <button className="btn-primary" onClick={() => window.location.reload()}>
              Try again
            </button>
          )}
          <Link to="/" className="btn-text" style={{ display: "inline-block", marginTop: 16 }}>
            About TournMate
          </Link>
        </div>
      </div>
    );
  }

  const p = state.preview;
  const notice = statusNotice(p);
  const open = p.status === "active";
  const sport = sportName(p.sport);
  const details = [capitalize(p.gameType), capitalize(p.skillLevel)].filter(Boolean);

  return (
    <div className="auth-page">
      <div className="auth-card invite-card">
        <p className="invite-eyebrow">🔒 Private Open Play</p>

        <div className="invite-header">
          <div className="invite-emoji" aria-hidden="true">{p.sportEmoji}</div>
          <div>
            <h1>{p.title || `${sport} Open Play`}</h1>
            <p className="invite-sport">{sport}{details.length ? ` · ${details.join(" · ")}` : ""}</p>
          </div>
        </div>

        <ul className="invite-facts">
          <li>
            <span aria-hidden="true">📅</span>
            <span>{p.dateLabel}</span>
          </li>
          {(p.venue || p.venueCity) && (
            <li>
              <span aria-hidden="true">📍</span>
              <span>{[p.venue, p.venueCity].filter(Boolean).join(", ")}</span>
            </li>
          )}
          {open && (
            <li>
              <span aria-hidden="true">👥</span>
              <span className={p.spotsLeft > 0 ? "invite-spots" : "invite-spots full"}>{spotsText(p)}</span>
            </li>
          )}
        </ul>

        <div className="invite-host">
          <PlayerAvatar
            photoURL={p.hostPhotoURL}
            avatarId={p.hostAvatarId}
            nameSeed={p.hostFirstName}
            className="invite-host-avatar"
          />
          <span>
            <strong>{p.hostFirstName || "A player"}</strong> invited you to play
          </span>
        </div>

        {notice && <div className="alert error">{notice}</div>}

        {open && (
          <>
            <a className="btn-primary invite-open" href={`tournmate://invite/${code}`}>
              Open in TournMate
            </a>

            <div className="auth-divider">
              <span>Don't have the app?</span>
            </div>

            <StoreButtons ios={config.iosStoreURL} android={playUrlWithReferrer(config.androidStoreURL, code)} />

            <p className="invite-hint">
              After installing, tap the invite link again, or enter this code in Open Play:
            </p>
            <button className="btn-outline invite-code" onClick={copyCode} aria-label="Copy invite code">
              <span className="invite-code-text">{formatInviteCode(code)}</span>
              <span className="invite-code-action">{copied ? "Copied" : "Copy invite code"}</span>
            </button>

            <p className="invite-version">Needs TournMate 1.11+ on iPhone or 1.4+ on Android.</p>
          </>
        )}
      </div>
    </div>
  );
}
