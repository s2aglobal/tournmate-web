import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import StoreButtons from "../components/shared/StoreButtons";
import { useSiteConfig, sportName } from "../services/siteConfig";
import {
  previewPartnerShare,
  normalizePartnerCode,
  callableErrorReason,
  partnerShareErrorMessage,
  PARTNER_SHARE_ERROR_MESSAGES,
  type PartnerSharePreview,
} from "../services/functions";

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; preview: PartnerSharePreview }
  | { kind: "error"; reason: string | null; message: string };

/** Live sports only (pickleball, tennis, badminton); anything else gets a neutral icon. */
const SPORT_EMOJI: Record<string, string> = { pickleball: "🏓", tennis: "🎾", badminton: "🏸" };

/**
 * Event date for the viewer. A start time shows in the viewer's own time zone,
 * 12-hour ("Sat, Jan 17 · 9:00 AM"); a date-only outside event shows just its
 * calendar day, never shifted by the viewer's zone.
 */
function dateLabel(p: PartnerSharePreview): string | null {
  if (p.startAt) {
    const d = new Date(p.startAt);
    const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
    return `${day} · ${time}`;
  }
  const m = p.dayKey?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function statusNotice(p: PartnerSharePreview): string | null {
  switch (p.status) {
    case "closed":
      return "This player isn't looking any more. They may have found a partner.";
    case "expired":
      return "This event has passed.";
    default:
      return null;
  }
}

/** `/partner/:code`: public preview of an adult "looking for a partner" post. No names, ratings or kid details. */
export default function PartnerSharePage() {
  const { code: rawCode = "" } = useParams();
  const code = normalizePartnerCode(rawCode);
  const config = useSiteConfig();
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    document.title = "Looking for a partner · TournMate";
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    // Keep the code in this page's URL out of Referer headers.
    const referrer = document.createElement("meta");
    referrer.name = "referrer";
    referrer.content = "no-referrer";
    document.head.appendChild(referrer);
    return () => { meta.remove(); referrer.remove(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    if (code.length !== 10) {
      setState({ kind: "error", reason: "SHARE_INVALID", message: PARTNER_SHARE_ERROR_MESSAGES.SHARE_INVALID });
      return;
    }
    previewPartnerShare(code)
      .then((preview) => !cancelled && setState({ kind: "ok", preview }))
      .catch((err) => {
        if (cancelled) return;
        setState({ kind: "error", reason: callableErrorReason(err), message: partnerShareErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (state.kind === "loading") {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (state.kind === "error") {
    const linkDead = state.reason === "SHARE_INVALID";
    const limited = state.reason === "RATE_LIMITED";
    return (
      <div className="auth-page">
        <div className="auth-card invite-card" style={{ textAlign: "center" }}>
          <div className="invite-emoji" aria-hidden="true">🤝</div>
          <h1>{linkDead ? "Post not found" : limited ? "Slow down a little" : "Something went wrong"}</h1>
          <p className="auth-subtitle">{state.message}</p>
          {!linkDead && !limited && (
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
  const open = p.status === "open";
  const sport = sportName(p.sport);
  const when = dateLabel(p);
  const gameType = p.gameType === "mixed" ? "Mixed doubles" : "Doubles";

  return (
    <div className="auth-page">
      <div className="auth-card invite-card">
        <p className="invite-eyebrow">🤝 Looking for a partner</p>

        <div className="invite-header">
          <div className="invite-emoji" aria-hidden="true">{SPORT_EMOJI[p.sport] ?? "🏆"}</div>
          <div>
            <h1>{p.eventName || `${sport} tournament`}</h1>
            <p className="invite-sport">{sport} · {gameType}</p>
          </div>
        </div>

        <ul className="invite-facts">
          {when && (
            <li>
              <span aria-hidden="true">📅</span>
              <span>{when}</span>
            </li>
          )}
          {p.city && (
            <li>
              <span aria-hidden="true">📍</span>
              <span>{p.city}</span>
            </li>
          )}
          {p.divisionLabel && (
            <li>
              <span aria-hidden="true">🎯</span>
              <span>{p.divisionLabel}</span>
            </li>
          )}
        </ul>

        {notice && <div className="alert error">{notice}</div>}

        {open && (
          <>
            <p className="invite-hint" style={{ marginTop: 0 }}>
              A TournMate player needs a partner for this event. Sign in to TournMate to see who it is and send a request.
            </p>
            <a className="btn-primary invite-open" href={`tournmate://partner/${code}`}>
              Open in TournMate
            </a>

            <div className="auth-divider">
              <span>Don't have the app?</span>
            </div>

            <StoreButtons ios={config.iosStoreURL} android={config.androidStoreURL} />

            <p className="invite-hint">After installing, sign in and tap this link again to respond.</p>
          </>
        )}

        {!open && (
          <>
            <p className="invite-hint">Find other players looking for partners in TournMate.</p>
            <StoreButtons ios={config.iosStoreURL} android={config.androidStoreURL} />
          </>
        )}
      </div>
    </div>
  );
}
