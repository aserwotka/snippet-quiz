import { PLAYER_KEY_LENGTH, normalizeCode, randomCode } from "./ids.ts";
import { AVATARS, MAX_NICK_LENGTH, MAX_PLAYERS, type JoinError, type MediaRef, type Phase, type PlayerView } from "./protocol.ts";

export interface VoiceQuestion {
  text: string;
  answer: string;
  points: number;
  /** Subtracted after a wrong answer; 0 or more. */
  penalty: number;
  questionMedia: MediaRef;
  answerMedia: MediaRef;
}

export interface Settings {
  countdownSeconds: number;
  lockoutSeconds: number;
  /** Counts down again before the question continues after a wrong answer. */
  countdownAfterWrong: boolean;
}

export interface Player {
  id: string; key: string; nick: string; avatar: string; score: number; connected: boolean; lockedUntil: number;
}

/**
 * Authoritative game state. Lives only on the Game Master's computer.
 * Contains no timers or I/O: the caller passes the time source and calls `tick`.
 */
export class Game {
  phase: Phase = "lobby";
  index = 0;
  answering: string | null = null;
  countdownEndsAt = 0;
  replays = 0;
  paused = false;
  readonly players: Player[] = [];

  constructor(readonly questions: VoiceQuestion[], readonly settings: Settings, private now: () => number = Date.now) {
    if (questions.length === 0) throw new Error("A game needs at least one question");
  }

  get question(): VoiceQuestion { return this.questions[this.index]!; }
  player(id: string) { return this.players.find((p) => p.id === id); }

  join(request: { key?: string; nick?: string; avatar?: string }): Player | JoinError {
    if (request.key) {
      const key = normalizeCode(request.key);
      const known = this.players.find((p) => p.key === key);
      if (!known) return "unknown_key";
      known.connected = true;
      return known;
    }
    const nick = (request.nick ?? "").replace(/[\p{C}\s]+/gu, " ").trim();
    if (!nick || [...nick].length > MAX_NICK_LENGTH) return "bad_nick";
    if (this.players.some((p) => p.nick.toLowerCase() === nick.toLowerCase())) return "nick_taken";
    if (this.players.length >= MAX_PLAYERS) return "full";
    const avatar = (AVATARS as readonly string[]).includes(request.avatar ?? "") ? request.avatar! : AVATARS[0];
    const player: Player = {
      id: randomCode(8), key: randomCode(PLAYER_KEY_LENGTH), nick, avatar, score: 0, connected: true, lockedUntil: 0,
    };
    this.players.push(player);
    return player;
  }

  disconnect(id: string) {
    const player = this.player(id);
    if (player) player.connected = false;
  }

  /** Frees a seat, e.g. when someone joined by mistake. */
  remove(id: string) {
    const at = this.players.findIndex((p) => p.id === id);
    if (at < 0) return;
    this.players.splice(at, 1);
    if (this.answering === id) { this.answering = null; this.phase = "question"; }
  }

  start() { if (this.phase === "lobby") this.beginCountdown(); }

  next() {
    if (this.phase !== "reveal") return;
    if (this.index + 1 >= this.questions.length) { this.phase = "summary"; return; }
    this.index++;
    this.beginCountdown();
  }

  private beginCountdown() {
    this.answering = null;
    for (const p of this.players) p.lockedUntil = 0;
    this.phase = "countdown";
    this.replays = 0;
    this.paused = false;
    this.countdownEndsAt = this.now() + this.settings.countdownSeconds * 1000;
  }

  /** Before a question, or before continuing it after a wrong answer. */
  get countingDown() { return this.phase === "countdown" || this.phase === "resuming"; }

  /** Returns true when the time alone changed the state. */
  tick(): boolean {
    if (!this.countingDown || this.now() < this.countdownEndsAt) return false;
    this.phase = "question";
    return true;
  }

  /** The first buzz to arrive wins. `index` guards against a late buzz meant for the previous question. */
  buzz(id: string, index: number): boolean {
    const player = this.player(id);
    if (!player || this.phase !== "question" || index !== this.index || this.now() < player.lockedUntil) return false;
    this.answering = id;
    this.phase = "answering";
    return true;
  }

  judge(correct: boolean) {
    if (this.phase !== "answering") return;
    const player = this.player(this.answering!);
    this.answering = null;
    if (correct) {
      this.showAnswer();
      if (player) player.score += this.question.points;
      return;
    }
    let continuesAt = this.now();
    this.phase = "question";
    if (this.settings.countdownAfterWrong) {
      this.phase = "resuming";
      continuesAt = this.countdownEndsAt = this.now() + this.settings.countdownSeconds * 1000;
    }
    if (!player) return;
    player.score -= this.question.penalty;
    // Counted from the moment the others can buzz, otherwise the countdown would use the lockout up.
    player.lockedUntil = continuesAt + this.settings.lockoutSeconds * 1000;
  }

  reveal() {
    if (this.phase !== "question" && this.phase !== "answering" && this.phase !== "resuming") return;
    this.answering = null;
    this.showAnswer();
  }

  private showAnswer() {
    this.phase = "reveal";
    this.paused = false;
  }

  /** The film or sound now on the players' screens, if any. */
  get playing(): MediaRef | null {
    const media = this.phase === "question" ? this.question.questionMedia : this.phase === "reveal" ? this.question.answerMedia : null;
    return media && media.kind !== "photo" ? media : null;
  }

  /** Plays it from the beginning. */
  replay() {
    if (!this.playing) return;
    this.replays++;
    this.paused = false;
  }

  togglePause() { if (this.playing) this.paused = !this.paused; }

  adjustScore(id: string, delta: number) {
    const player = this.player(id);
    if (player && Number.isFinite(delta)) player.score += delta;
  }

  /** The only way game data reaches players: hidden information is never included. */
  viewFor(id: string): PlayerView {
    const now = this.now();
    const showQuestion = this.phase === "question" || this.phase === "answering" || this.phase === "resuming" || this.phase === "reveal";
    const { text, questionMedia, answer, answerMedia } = this.question;
    return {
      phase: this.phase,
      number: this.index + 1,
      total: this.questions.length,
      players: this.players.map(({ id, nick, avatar, score, connected }) => ({ id, nick, avatar, score, connected })),
      you: id,
      answering: this.answering,
      countdownMs: this.countingDown ? Math.max(0, this.countdownEndsAt - now) : 0,
      lockedMs: Math.max(0, (this.player(id)?.lockedUntil ?? 0) - now),
      question: showQuestion ? { text, media: questionMedia } : null,
      answer: this.phase === "reveal" ? { text: answer, media: answerMedia } : null,
      replays: this.replays,
      paused: this.paused,
    };
  }

  /** Media every player should have by now, most urgent first: this question and the next one. */
  wantedMedia(): string[] {
    if (this.phase === "summary") return [];
    return this.questions.slice(this.index, this.index + 2).flatMap((q) => [q.questionMedia.id, q.answerMedia.id]);
  }
}
