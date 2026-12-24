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
