import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { sportName } from "../services/siteConfig";
import {
  previewCoachLink,
  sendCoachNote,
  normalizeCoachCode,
  callableErrorReason,
  coachErrorMessage,
  COACH_ERROR_MESSAGES,
  type CoachLinkPreview,
} from "../services/functions";

/*
 * `/coach/:code`: a coach leaves a note for a kid (My Family slice 4,
 * slice4-coach-notes-spec.md). No sign-in. The page shows only the kid's
 * public name and the sport; notes go to the parent, who OKs each one
 * before it shows in the app. Not indexed.
 */

const NOTE_MAX = 500;
const NAME_MAX = 40;
const DEAD_LINK = ["COACH_LINK_INVALID", "COACH_LINK_EXPIRED", "COACH_LINK_STOPPED", "COACH_LINK_FULL"];

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; preview: CoachLinkPreview }
  | { kind: "error"; reason: string | null; message: string };

const TITLES: Record<string, string> = {
  COACH_LINK_INVALID: "Link not found",
  COACH_LINK_EXPIRED: "Link expired",
  COACH_LINK_STOPPED: "Link turned off",
  COACH_LINK_FULL: "All notes sent",
};

/** Dev server only: `/coach/DEMO000000?demo=ok|locked|expired` renders without calling the server. */
const DEMO = import.meta.env.DEV ? new URLSearchParams(window.location.search).get("demo") : null;
const DEMO_PREVIEW: CoachLinkPreview = {
  kidName: "Maya R.", sport: "badminton", coachName: null, notesLeft: 5, expiresAt: Date.now() + 7 * 86400_000,
};

function endDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function firstName(name: string): string {
  return name.split(" ")[0] || name;
}

export default function CoachPage() {
  const { code: rawCode = "" } = useParams();
  const code = normalizeCoachCode(rawCode);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentLeft, setSentLeft] = useState<number | null>(null);

  useEffect(() => {
    document.title = "Leave a note · TournMate";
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
    if (DEMO) {
      if (DEMO === "expired") {
        setState({ kind: "error", reason: "COACH_LINK_EXPIRED", message: COACH_ERROR_MESSAGES.COACH_LINK_EXPIRED });
      } else {
        const preview = DEMO === "locked" ? { ...DEMO_PREVIEW, coachName: "Coach Ravi", notesLeft: 2 } : DEMO_PREVIEW;
        setState({ kind: "ok", preview });
        if (preview.coachName) setName(preview.coachName);
      }
      return;
    }
    if (code.length !== 10) {
      setState({ kind: "error", reason: "COACH_LINK_INVALID", message: COACH_ERROR_MESSAGES.COACH_LINK_INVALID });
      return;
    }
    previewCoachLink(code)
      .then((preview) => {
        if (cancelled) return;
        setState({ kind: "ok", preview });
        if (preview.coachName) setName(preview.coachName);
      })
      .catch((err) => {
        if (!cancelled) setState({ kind: "error", reason: callableErrorReason(err), message: coachErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state.kind !== "ok") return;
    setSending(true);
    setError(null);
    try {
      const { notesLeft } = DEMO ? { notesLeft: state.preview.notesLeft - 1 } : await sendCoachNote(code, name.trim(), text.trim());
      setSentLeft(notesLeft);
      setText("");
      setState({ kind: "ok", preview: { ...state.preview, coachName: state.preview.coachName ?? name.trim(), notesLeft } });
    } catch (err) {
      const reason = callableErrorReason(err);
      if (reason && DEAD_LINK.includes(reason)) {
        setState({ kind: "error", reason, message: coachErrorMessage(err) });
      } else {
        setError(coachErrorMessage(err));
      }
    } finally {
      setSending(false);
    }
  }

  if (state.kind === "loading") {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (state.kind === "error") {
    const dead = state.reason !== null && DEAD_LINK.includes(state.reason);
    return (
      <div className="auth-page">
        <div className="auth-card invite-card" style={{ textAlign: "center" }}>
          <div className="invite-emoji" aria-hidden="true">📝</div>
          <h1>{(state.reason && TITLES[state.reason]) || "Something went wrong"}</h1>
          <p className="auth-subtitle">{state.message}</p>
          {!dead && (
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
  const kid = firstName(p.kidName);
  const sport = sportName(p.sport);
  const locked = !!p.coachName;
  const canSend = name.trim().length >= 2 && text.trim().length > 0 && !sending && p.notesLeft > 0;

  return (
    <div className="auth-page">
      <div className="auth-card invite-card coach-card">
        <p className="invite-eyebrow">📝 Coach note</p>
        <h1 className="coach-title">
          Leave a note for <strong>{p.kidName}</strong>
        </h1>
        <p className="invite-sport">{sport}</p>

        {sentLeft !== null && (
          <div className="alert success" role="status">
            Sent. {kid}'s parent will see it after they OK it.
            {sentLeft > 0 ? ` You can send ${sentLeft} more until ${endDate(p.expiresAt)}.` : " That was the last note on this link."}
          </div>
        )}

        {p.notesLeft > 0 ? (
          <form onSubmit={submit} noValidate>
            <div className="form-group">
              <label htmlFor="coach-name">Your name</label>
              <input
                id="coach-name"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
                placeholder="e.g. Coach Ravi"
                autoComplete="name"
                readOnly={locked}
                aria-describedby={locked ? "coach-name-hint" : undefined}
              />
              {locked && (
                <p id="coach-name-hint" className="coach-hint">This link belongs to {p.coachName}.</p>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="coach-note">Note</label>
              <textarea
                id="coach-note"
                className="form-input coach-note"
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, NOTE_MAX))}
                placeholder={`What went well, and what should ${kid} practise next?`}
                rows={6}
              />
              <p className="coach-count" aria-live="polite">{text.length}/{NOTE_MAX}</p>
            </div>
            {error && <div className="alert error">{error}</div>}
            <button type="submit" className="btn-primary coach-send" disabled={!canSend}>
              {sending ? "Sending…" : "Send note"}
            </button>
            <p className="invite-hint">
              Notes are private to {kid}'s parent and show only after they OK them. No links, emails or phone
              numbers. {p.notesLeft} note{p.notesLeft === 1 ? "" : "s"} left · link ends {endDate(p.expiresAt)}.
            </p>
          </form>
        ) : (
          <p className="auth-subtitle">That was the last note on this link. Thank you!</p>
        )}
      </div>
    </div>
  );
}
