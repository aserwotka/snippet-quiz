import type { Level } from "./levels.ts";

export const MAX_PLAYERS = 8;
export const MAX_NICK_LENGTH = 16;
export const AVATARS = ["🦊", "🐼", "🐸", "🦁", "🐙", "🦉", "🐧", "🐲", "🦄", "🐝", "🐢", "🦖"] as const;

export type Phase = "lobby" | "countdown" | "question" | "answering" | "resuming" | "closed" | "reveal" | "choosing" | "preparing" | "summary";

/** A choice on the board of a tournament. `set` is an index in `BoardView.sets`. */
export interface Cell { set: number; level: Level }

export interface BoardView {
  /** `left`: how many questions remain on each level, from the easiest. */
  sets: { name: string; left: number[] }[];
  chooser: string | null;
  choosingMs: number;
}

/** A media item as announced to players. The key is only present once the item may be shown. */
export interface MediaRef { id: string; key: string; kind: MediaKind }
export type MediaKind = "photo" | "video" | "audio";

export interface PublicPlayer { id: string; nick: string; avatar: string; score: number; connected: boolean }

/** A multiple choice question as players see it. */
export interface ChoiceView {
  options: string[];
  /** Everyone's choices are visible at once. */
  picks: { id: string; option: number }[];
  /** Time left for choosing; null without a limit. */
  limitMs: number | null;
  /** Known only after the reveal, like the points. */
  correct: number | null;
  gains: { id: string; points: number }[];
}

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
  /** Known before the question is shown, so that the page can prepare the right controls. */
  mode: "voice" | "choice";
  question: { text: string; media: MediaRef | null } | null;
  answer: { text: string; media: MediaRef | null } | null;
  choice: ChoiceView | null;
  /** Only in a tournament, in the lobby and while the next question is being chosen. */
  board: BoardView | null;
  /** Only in a tournament: where the current question comes from. */
  topic: { set: string; level: Level } | null;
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
  /** The Game Master closed the session: do not try to reconnect. A saved one may be opened again with the same code. */
  | { t: "ended"; saved?: boolean }
  | { t: "view"; view: PlayerView };

export type ToGm =
  | { t: "join"; key?: string; nick?: string; avatar?: string; have: string[] }
  | { t: "buzz"; question: number }
  /** `ms`: time from the moment the question appeared on this player's screen. */
  | { t: "choose"; question: number; option: number; ms: number }
  /** Choosing the next question in a tournament; null means a random one. */
  | { t: "pick"; question: number; cell: Cell | null }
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
  if (m.t === "choose" && Number.isInteger(m.question) && Number.isInteger(m.option) && Number.isFinite(m.ms)) {
    return { t: "choose", question: m.question as number, option: m.option as number, ms: m.ms as number };
  }
  if (m.t === "pick" && Number.isInteger(m.question)) {
    const cell = m.cell as Partial<Cell> | null | undefined;
    if (cell === null) return { t: "pick", question: m.question as number, cell };
    if (typeof cell === "object" && Number.isInteger(cell.set) && (cell.level === 1 || cell.level === 2 || cell.level === 3))
      return { t: "pick", question: m.question as number, cell: { set: cell.set!, level: cell.level } };
  }
  if (m.t === "have" && isText(m.id, 64)) return { t: "have", id: m.id };
  if (m.t === "join") {
    const optional = (v: unknown) => (isText(v, 100) ? v : undefined);
    const have = Array.isArray(m.have) ? m.have.filter((x): x is string => isText(x, 64)).slice(0, 200) : [];
    return { t: "join", key: optional(m.key), nick: optional(m.nick), avatar: optional(m.avatar), have };
  }
  return null;
}
