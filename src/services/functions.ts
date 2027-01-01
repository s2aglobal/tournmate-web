import { getFunctions, httpsCallable, FunctionsError } from "firebase/functions";
import app from "./firebase";

/** Callables live in us-central1, same as the apps' CloudFunctions wrappers. */
const functions = getFunctions(app, "us-central1");

/**
 * Validates and moderates an uploaded photo at `path`
 * (`profilePhotos/{uid}/{photoId}.jpg`), then sets it on the caller's player.
 */
export async function setProfilePhoto(path: string): Promise<{ photoURL: string }> {
  const fn = httpsCallable<{ path: string }, { photoURL: string }>(functions, "setProfilePhoto");
  return (await fn({ path })).data;
}

/** Clears the caller's photo and deletes their files. Idempotent. */
export async function removeProfilePhoto(): Promise<{ status: string }> {
  const fn = httpsCallable<Record<string, never>, { status: string }>(functions, "removeProfilePhoto");
  return (await fn({})).data;
}

/**
 * Private profile fields the web sends. The web no longer collects a phone
 * number, and the email is never sent: the server always takes it from
 * Firebase Auth.
 */
export interface PrivateProfileInput {
  /** Epoch milliseconds (the server also accepts an ISO date). */
  dateOfBirth?: number;
  homePostalCode?: string;
  weightKg?: number;
}

/**
 * Writes the caller's owner-only `playerPrivate/{myId}` doc. The server
 * validates every field and refreshes the email from Auth.
 */
export async function updatePrivateProfile(input: PrivateProfileInput): Promise<void> {
  const fn = httpsCallable<PrivateProfileInput, unknown>(functions, "updatePrivateProfile");
  await fn(input);
}

/**
 * The server's user-facing HttpsError message, a PhotoUploadError's message
 * (see profilePhotos.ts), or `fallback`.
 */
export function callableErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.name === "PhotoUploadError") return err.message;
  if (err instanceof FunctionsError && err.message && err.code !== "functions/internal") {
    return err.message;
  }
  return fallback;
}

// ── Private Open Play invites ────────────────────────────────────────────

export type InviteSessionStatus = "active" | "started" | "cancelled" | "completed";
export type InviteMemberState = "none" | "invited" | "joined" | "waitlisted" | "host" | "removed";

/**
 * `previewInvite` result: the public preview of a private session. It never
 * carries attendee names, the address, notes or cost.
 */
export interface InvitePreview {
  sessionId: string;
  sport: string;
  sportEmoji: string;
  title: string;
  /** ISO 8601. */
  date: string;
  /** Server-formatted in the session's time zone, e.g. "Sat, Dec 20 · 7:00 PM". */
  dateLabel: string;
  durationMinutes: number;
  timeZone: string;
  gameType: string;
  skillLevel: string;
  venue: string;
  venueCity: string;
  hostFirstName: string;
  hostAvatarId: string | null;
  hostPhotoURL: string | null;
  spotsLeft: number;
  capacity: number;
  waitlistCount: number;
  status: InviteSessionStatus;
  memberState: InviteMemberState;
}

/** Strips a pasted code / link down to the bare code ("K7P2QX9MDA"). */
export function normalizeInviteCode(raw: string): string {
  const fromLink = raw.match(/\/invite\/([^/?#\s]+)/i);
  return (fromLink ? fromLink[1] : raw).replace(/[^a-z0-9]/gi, "").toUpperCase();
}

/** "K7P2QX9MDA" → "K7P2Q-X9MDA" (other lengths unchanged). */
export function formatInviteCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

/** Public preview of a private session from its invite code. Works signed out. */
export async function previewInvite(code: string): Promise<InvitePreview> {
  const fn = httpsCallable<{ code: string }, InvitePreview>(functions, "previewInvite");
  return (await fn({ code: normalizeInviteCode(code) })).data;
}

/** The server's `details.reason` on a callable error ("INVITE_RESET", …), if any. */
export function callableErrorReason(err: unknown): string | null {
  if (!(err instanceof FunctionsError)) return null;
  const details = err.details as { reason?: unknown } | undefined;
  return typeof details?.reason === "string" ? details.reason : null;
}

export const INVITE_ERROR_MESSAGES: Record<string, string> = {
  INVITE_INVALID: "This invite link isn't valid. Check the link or ask the host to send it again.",
  INVITE_RESET: "This invite link was reset. Ask the host for the new one.",
  RATE_LIMITED: "Too many tries. Please wait a minute and try again.",
};

/** Friendly message for a `previewInvite` / `joinByInvite` error. */
export function inviteErrorMessage(err: unknown, fallback = "Could not load this invite. Please try again."): string {
  const reason = callableErrorReason(err);
  if (reason && INVITE_ERROR_MESSAGES[reason]) return INVITE_ERROR_MESSAGES[reason];
  return callableErrorMessage(err, fallback);
}

// ── My Family: coach notes by link ───────────────────────────────────────

/**
 * `previewCoachLink` result. Only the kid's public name ("Maya R."), the
 * sport and the link's state: never the parent, birth year or other notes.
 */
export interface CoachLinkPreview {
  kidName: string;
  sport: string;
  /** Set once the first note is sent: the link belongs to this coach. */
  coachName: string | null;
  notesLeft: number;
  /** Epoch milliseconds. */
  expiresAt: number;
}

/** Strips a pasted code / /coach/ link down to the bare code. */
export function normalizeCoachCode(raw: string): string {
  const fromLink = raw.match(/\/coach\/([^/?#\s]+)/i);
  // Same look-alike mapping as the server (O→0, I/L→1), so the 10-character check matches it.
  return (fromLink ? fromLink[1] : raw).replace(/[^a-z0-9]/gi, "").toUpperCase()
    .replace(/O/g, "0").replace(/[IL]/g, "1");
}

/** Works signed out (the coach has no account). */
export async function previewCoachLink(code: string): Promise<CoachLinkPreview> {
  const fn = httpsCallable<{ code: string }, CoachLinkPreview>(functions, "previewCoachLink");
  return (await fn({ code: normalizeCoachCode(code) })).data;
}

/** Sends one note; it waits for the parent's OK. Works signed out. */
export async function sendCoachNote(code: string, coachName: string, text: string): Promise<{ notesLeft: number }> {
  const fn = httpsCallable<{ code: string; coachName: string; text: string }, { notesLeft: number }>(functions, "sendCoachNote");
  return (await fn({ code: normalizeCoachCode(code), coachName, text })).data;
}

export const COACH_ERROR_MESSAGES: Record<string, string> = {
  COACH_LINK_INVALID: "This link doesn't work. Check it with the parent who sent it.",
  COACH_LINK_EXPIRED: "This link has expired. Ask the parent for a new one.",
  COACH_LINK_STOPPED: "This link was turned off by the parent.",
  COACH_LINK_FULL: "This link has already been used for 5 notes. Ask the parent for a new one.",
  NOTE_TEXT_REJECTED: "Please remove links, emails, phone numbers or bad words from the note.",
  RATE_LIMITED: "Too many tries. Please wait a minute and try again.",
};

/** Friendly message for a coach-link error (COACH_NAME_LOCKED / INVALID_NAME keep the server's text). */
export function coachErrorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  const reason = callableErrorReason(err);
  if (reason && COACH_ERROR_MESSAGES[reason]) return COACH_ERROR_MESSAGES[reason];
  return callableErrorMessage(err, fallback);
}

// ── Partner search: shared "looking for a partner" links ─────────────────

/**
 * `previewPartnerShare` result (adult posts only). Event facts and the
 * post's division: never the poster's name, rating or anything about kids.
 */
export interface PartnerSharePreview {
  sport: string;
  eventName: string;
  /** "YYYY-MM-DD" in the event's own calendar (outside events may have only this). */
  dayKey: string | null;
  /** Epoch milliseconds, when the event has a start time. */
  startAt: number | null;
  timeZone: string | null;
  city: string | null;
  divisionLabel: string;
  gameType: "doubles" | "mixed" | string;
  status: "open" | "closed" | "expired";
  postId: string;
}

/** Strips a pasted code / /partner/ link down to the bare code (same look-alike mapping as the server). */
export function normalizePartnerCode(raw: string): string {
  const fromLink = raw.match(/\/partner\/([^/?#\s]+)/i);
  return (fromLink ? fromLink[1] : raw).replace(/[^a-z0-9]/gi, "").toUpperCase()
    .replace(/O/g, "0").replace(/[IL]/g, "1");
}

/** Works signed out. */
export async function previewPartnerShare(code: string): Promise<PartnerSharePreview> {
  const fn = httpsCallable<{ code: string }, PartnerSharePreview>(functions, "previewPartnerShare");
  return (await fn({ code: normalizePartnerCode(code) })).data;
}

export const PARTNER_SHARE_ERROR_MESSAGES: Record<string, string> = {
  SHARE_INVALID: "This link doesn't work any more. The player may have found a partner or closed the post.",
  RATE_LIMITED: "Too many tries. Please wait a few minutes and try again.",
};

export function partnerShareErrorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  const reason = callableErrorReason(err);
  if (reason && PARTNER_SHARE_ERROR_MESSAGES[reason]) return PARTNER_SHARE_ERROR_MESSAGES[reason];
  return callableErrorMessage(err, fallback);
}
