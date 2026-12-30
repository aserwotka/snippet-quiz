export const MAX_PLAYERS = 8;
export const MAX_NICK_LENGTH = 16;
export const AVATARS = ["🦊", "🐼", "🐸", "🦁", "🐙", "🦉", "🐧", "🐲", "🦄", "🐝", "🐢", "🦖"] as const;

export type Phase = "lobby" | "countdown" | "question" | "answering" | "resuming" | "reveal" | "summary";

/** A media item as announced to players. The key is only present once the item may be shown. */
export interface MediaRef { id: string; key: string; kind: MediaKind }
export type MediaKind = "photo" | "video" | "audio";

export interface PublicPlayer { id: string; nick: string; avatar: string; score: number; connected: boolean }

/** Everything a single player is allowed to know. */
export interface PlayerView {
  phase: Phase;
  number: number;
  total: number;
  players: PublicPlayer[];
  you: string;
  answering: string | null;
  /** Remaining time, not a timestamp, so clocks do not have to agree. */
  countdownMs: number;
  lockedMs: number;
  question: { text: string; media: MediaRef } | null;
  answer: { text: string; media: MediaRef } | null;
  /** Grows when the Game Master plays the current film or sound again. */
  replays: number;
  /** The Game Master stopped the film or sound. */
  paused: boolean;
}

export type JoinError = "full" | "nick_taken" | "bad_nick" | "unknown_key";

export type ToPlayer =
  | { t: "welcome"; key: string }
  | { t: "rejected"; reason: JoinError }
  | { t: "replaced" }
  /** The Game Master closed the session: do not try to reconnect. */
  | { t: "ended" }
  | { t: "view"; view: PlayerView };

export type ToGm =
  | { t: "join"; key?: string; nick?: string; avatar?: string; have: string[] }
  | { t: "buzz"; question: number }
  | { t: "have"; id: string };

/** Precedes the binary chunks of one media item on the media channel. */
export interface MediaHeader { id: string; size: number }

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Players are untrusted: anything unexpected is dropped. */
export function parseToGm(raw: unknown): ToGm | null {
  if (typeof raw !== "string" || raw.length > 20_000) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw); } catch { return null; }
  if (typeof m !== "object" || m === null) return null;
  if (m.t === "buzz" && Number.isInteger(m.question)) return { t: "buzz", question: m.question as number };
  if (m.t === "have" && isText(m.id, 64)) return { t: "have", id: m.id };
  if (m.t === "join") {
    const optional = (v: unknown) => (isText(v, 100) ? v : undefined);
    const have = Array.isArray(m.have) ? m.have.filter((x): x is string => isText(x, 64)).slice(0, 200) : [];
    return { t: "join", key: optional(m.key), nick: optional(m.nick), avatar: optional(m.avatar), have };
  }
  return null;
}
