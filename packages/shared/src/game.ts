import { PLAYER_KEY_LENGTH, normalizeCode, randomCode } from "./ids.ts";
import { LEVELS, type Level } from "./levels.ts";
import { AVATARS, MAX_NICK_LENGTH, MAX_PLAYERS, type BoardView, type Cell, type ChoiceView, type JoinError, type MediaRef, type Phase, type PlayerView } from "./protocol.ts";

export interface Choice {
  options: string[];
  /** Index of the only correct option. */
  correct: number;
  /** 0 turns the limit off. */
  limitSeconds: number;
  /** For the first, second... correct answer; further players get the last value. */
  points: number[];
}

/** Answered aloud after a buzz, or by choosing one of the options when `choice` is present. */
export interface Question {
  text: string;
  answer: string;
  /** For a question answered aloud. */
  points: number;
  /** Subtracted after a wrong answer, aloud or chosen; 0 turns it off. */
  penalty: number;
  /** Both are null in a question with text only. */
  questionMedia: MediaRef | null;
  answerMedia: MediaRef | null;
  choice: Choice | null;
  topic: { setId: string; set: string; level: Level };
}

/** Time for choosing the next question in a tournament. */
export const CHOOSING_SECONDS = 20;
// Lets answers sent at the last moment arrive.
const GRACE_MS = 500;
// The largest believable delay between showing a question on the two sides.
const MAX_DELAY_MS = 2000;

export interface Settings {
  /** Whoever answers correctly chooses the set and the level of the next question. */
  tournament?: boolean;
  countdownSeconds: number;
  lockoutSeconds: number;
  /** Counts down again before the question continues after a wrong answer. */
  countdownAfterWrong: boolean;
}

/** What is kept about a player between openings of a session. */
export interface SavedPlayer { id: string; key: string; nick: string; avatar: string; score: number }

/** `completed`: number of questions whose answer has been revealed. */
export interface Progress { completed: number; players: SavedPlayer[] }

export interface Player extends SavedPlayer {
  connected: boolean; lockedUntil: number;
  /** Score changes of the unfinished question. They are not saved, because that question will be asked again. */
  provisional: number;
  /** The player's own time counts only if they were present when the question appeared. */
  ownTime: boolean;
}

/**
 * Authoritative game state. Lives only on the Game Master's computer.
 * Contains no timers or I/O: the caller passes the time source and calls `tick`.
 */
export class Game {
  phase: Phase = "lobby";
  /** Number of the current question in the whole session, from 0. */
  index: number;
  answering: string | null = null;
  countdownEndsAt = 0;
  replays = 0;
  paused = false;
  /** When the current question appeared. */
  private openedAt = 0;
  private picks = new Map<string, { option: number; ms: number }>();
  private gains = new Map<string, number>();
  /** Who answered the current question correctly; the fastest one after voting. */
  private winner: string | null = null;
  /** The player choosing the next question of a tournament. */
  chooser: string | null = null;
  private choosingEndsAt = 0;
  /** All sets of the session, so that the board does not change when one runs out. */
  private readonly sets: { id: string; name: string }[];
  readonly players: Player[] = [];

  /** `questions` are only those still to be played; `saved` continues an earlier session. */
  constructor(private questions: Question[], readonly settings: Settings, private now: () => number = Date.now, private saved: Progress | null = null) {
    if (questions.length === 0) throw new Error("A game needs at least one question");
    this.index = saved?.completed ?? 0;
    this.sets = [...new Map(questions.map(({ topic }) => [topic.setId, { id: topic.setId, name: topic.set }])).values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const p of saved?.players ?? []) this.players.push({ ...p, connected: false, lockedUntil: 0, provisional: 0, ownTime: false });
  }

  /** Continues a session loaded from the disk. */
  get resumed() { return this.saved !== null; }
  get total() { return (this.saved?.completed ?? 0) + this.questions.length; }
  questionAt(index: number): Question | undefined { return this.questions[index - (this.saved?.completed ?? 0)]; }
  /** In the order of the game; a tournament changes the order of the questions not played yet. */
  get order(): readonly Question[] { return this.questions; }
  get question(): Question { return this.questionAt(this.index)!; }

  /** An interrupted question does not count: it will be asked again from the beginning. */
  get progress(): Progress {
    return {
      completed: this.index + (this.phase === "reveal" || this.phase === "summary" ? 1 : 0),
      players: this.players.map(({ id, key, nick, avatar, score, provisional }) => ({ id, key, nick, avatar, score: score - provisional })),
    };
  }
  player(id: string) { return this.players.find((p) => p.id === id); }

  join(request: { key?: string; nick?: string; avatar?: string }): Player | JoinError {
    if (request.key) {
      const key = normalizeCode(request.key);
      const known = this.players.find((p) => p.key === key);
      if (!known) return "unknown_key";
      known.connected = true;
      known.ownTime = false;
      return known;
    }
    const nick = (request.nick ?? "").replace(/[\p{C}\s]+/gu, " ").trim();
    if (!nick || [...nick].length > MAX_NICK_LENGTH) return "bad_nick";
    if (this.players.some((p) => p.nick.toLowerCase() === nick.toLowerCase())) return "nick_taken";
    if (this.players.length >= MAX_PLAYERS) return "full";
    const avatar = (AVATARS as readonly string[]).includes(request.avatar ?? "") ? request.avatar! : AVATARS[0];
    const player: Player = {
      id: randomCode(8), key: randomCode(PLAYER_KEY_LENGTH), nick, avatar, score: 0, connected: true, lockedUntil: 0, provisional: 0, ownTime: false,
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
    this.picks.delete(id);
    if (this.winner === id) this.winner = null;
    if (this.chooser === id) this.pick(null, null);
    if (this.answering === id) { this.answering = null; this.phase = "question"; }
  }

  start() { if (this.phase === "lobby") this.beginCountdown(); }

  next() {
    if (this.phase !== "reveal") return;
    if (this.index + 1 >= this.total) { this.phase = "summary"; return; }
    this.index++;
    if (!this.settings.tournament) return this.beginCountdown();
    const chooser = this.winner && this.player(this.winner);
    this.phase = "choosing";
    this.replays = 0;
    this.paused = false;
    if (chooser && chooser.connected && this.topicsLeft > 1) {
      this.chooser = chooser.id;
      this.choosingEndsAt = this.now() + CHOOSING_SECONDS * 1000;
    } else this.pick(null, null);
  }

  private get left() { return this.questions.slice(this.index - (this.saved?.completed ?? 0)); }
  private get topicsLeft() { return new Set(this.left.map(({ topic }) => `${topic.level} ${topic.setId}`)).size; }

  /**
   * Chooses the next question of a tournament. `by` is the player, or null for the Game Master.
   * Without a cell it is random: the questions were shuffled when the session was prepared.
   */
  pick(by: string | null, cell: Cell | null): boolean {
    if (this.phase !== "choosing" || (by !== null && by !== this.chooser)) return false;
    const setId = cell && this.sets[cell.set]?.id;
    const at = cell ? this.left.findIndex(({ topic }) => topic.setId === setId && topic.level === cell.level) : 0;
    if (at < 0) return false;
    const current = this.index - (this.saved?.completed ?? 0);
    this.questions.splice(current, 0, ...this.questions.splice(current + at, 1));
    this.chooser = null;
    this.phase = "preparing";
    return true;
  }

  /** Called when the players have the media of the chosen question, which could not be sent earlier. */
  begin() { if (this.phase === "preparing") this.beginCountdown(); }

  private beginCountdown() {
    this.answering = null;
    this.winner = null;
    this.picks.clear();
    this.gains.clear();
    for (const p of this.players) { p.lockedUntil = 0; p.provisional = 0; p.ownTime = p.connected; }
    this.phase = "countdown";
    this.replays = 0;
    this.paused = false;
    this.countdownEndsAt = this.now() + this.settings.countdownSeconds * 1000;
  }

  /** Before a question, or before continuing it after a wrong answer. */
  get countingDown() { return this.phase === "countdown" || this.phase === "resuming"; }

  /** Returns true when the time alone changed the state. */
  tick(): boolean {
    const at = this.nextChangeAt;
    if (at === null || this.now() < at) return false;
    if (this.phase === "choosing") return this.pick(null, null);
    if (this.phase === "countdown") this.openedAt = this.now();
    this.phase = this.countingDown ? "question" : "closed";
    return true;
  }

  /** When `tick` will have something to do. */
  get nextChangeAt(): number | null {
    if (this.countingDown) return this.countdownEndsAt;
    if (this.phase === "choosing") return this.choosingEndsAt;
    const limit = this.question.choice?.limitSeconds;
    return this.phase === "question" && limit ? this.openedAt + limit * 1000 + GRACE_MS : null;
  }

  /** The first choice is final. Choosing ends when everyone present has chosen or the time is up. */
  choose(id: string, index: number, option: number, ms: number): boolean {
    const { choice } = this.question, player = this.player(id);
    if (!choice || !player || this.phase !== "question" || index !== this.index || this.picks.has(id)) return false;
    if (!Number.isInteger(option) || option < 0 || option >= choice.options.length) return false;
    const elapsed = this.now() - this.openedAt;
    this.picks.set(id, { option, ms: player.ownTime ? Math.min(elapsed, Math.max(0, elapsed - MAX_DELAY_MS, ms)) : elapsed });
    if (this.players.every((p) => !p.connected || this.picks.has(p.id))) this.phase = "closed";
    return true;
  }

  /** Number of players who have chosen an option. */
  get chosen() { return this.picks.size; }

  /** The first buzz to arrive wins. `index` guards against a late buzz meant for the previous question. */
  buzz(id: string, index: number): boolean {
    const player = this.player(id);
    if (!player || this.question.choice || this.phase !== "question" || index !== this.index || this.now() < player.lockedUntil) return false;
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
      if (player) { player.score += this.question.points; this.winner = player.id; }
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
    player.provisional -= this.question.penalty;
    // Counted from the moment the others can buzz, otherwise the countdown would use the lockout up.
    player.lockedUntil = continuesAt + this.settings.lockoutSeconds * 1000;
  }

  reveal() {
    if (this.phase !== "question" && this.phase !== "answering" && this.phase !== "resuming" && this.phase !== "closed") return;
    this.answering = null;
    this.showAnswer();
  }

  private showAnswer() {
    this.phase = "reveal";
    this.paused = false;
    for (const p of this.players) p.provisional = 0;
    const { choice, penalty } = this.question;
    if (!choice) return;
    const correct = [...this.picks].filter(([, pick]) => pick.option === choice.correct).sort(([, a], [, b]) => a.ms - b.ms);
    this.winner = correct[0]?.[0] ?? null;
    correct.forEach(([id], place) => {
      const points = choice.points[Math.min(place, choice.points.length - 1)] ?? 0;
      this.gains.set(id, points);
      this.adjustScore(id, points);
    });
    if (!penalty) return;
    for (const [id, pick] of this.picks) {
      if (pick.option === choice.correct) continue;
      this.gains.set(id, -penalty);
      this.adjustScore(id, -penalty);
    }
  }

  /** The film or sound now on the players' screens, if any. */
  get playing(): MediaRef | null {
    const media = this.phase === "question" || this.phase === "closed" ? this.question.questionMedia : this.phase === "reveal" ? this.question.answerMedia : null;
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
    const showQuestion = this.phase === "question" || this.phase === "answering" || this.phase === "resuming" || this.phase === "closed" || this.phase === "reveal";
    const { text, questionMedia, answer, answerMedia } = this.question;
    return {
      phase: this.phase,
      number: this.index + 1,
      total: this.total,
      players: this.players.map(({ id, nick, avatar, score, connected }) => ({ id, nick, avatar, score, connected })),
      you: id,
      answering: this.answering,
      countdownMs: this.countingDown ? Math.max(0, this.countdownEndsAt - now) : 0,
      lockedMs: Math.max(0, (this.player(id)?.lockedUntil ?? 0) - now),
      // While choosing, the next question is not known yet.
      mode: this.phase !== "choosing" && this.question.choice ? "choice" : "voice",
      choice: showQuestion ? this.choiceView() : null,
      board: this.settings.tournament && (this.phase === "lobby" || this.phase === "choosing") ? this.boardView() : null,
      topic: this.settings.tournament && (showQuestion || this.phase === "countdown" || this.phase === "preparing") ? { set: this.question.topic.set, level: this.question.topic.level } : null,
      question: showQuestion ? { text, media: questionMedia } : null,
      answer: this.phase === "reveal" ? { text: answer, media: answerMedia } : null,
      replays: this.replays,
      paused: this.paused,
    };
  }

  private boardView(): BoardView {
    return {
      sets: this.sets.map(({ id, name }) => ({ name, left: LEVELS.map((level) => this.left.filter(({ topic }) => topic.setId === id && topic.level === level).length) })),
      chooser: this.chooser,
      choosingMs: this.chooser ? Math.max(0, this.choosingEndsAt - this.now()) : 0,
    };
  }

  private choiceView(): ChoiceView | null {
    const { choice } = this.question;
    if (!choice) return null;
    const revealed = this.phase === "reveal";
    return {
      options: choice.options,
      picks: [...this.picks].map(([id, { option }]) => ({ id, option })),
      limitMs: !choice.limitSeconds ? null : this.phase === "question" ? Math.max(0, this.openedAt + choice.limitSeconds * 1000 - this.now()) : 0,
      correct: revealed ? choice.correct : null,
      gains: revealed ? [...this.gains].map(([id, points]) => ({ id, points })) : [],
    };
  }

  /** Media every player should have by now, most urgent first: this question and, if already known, the next one. */
  wantedMedia(): string[] {
    if (this.phase === "summary" || this.phase === "choosing") return [];
    return [this.question, this.settings.tournament ? undefined : this.questionAt(this.index + 1)].flatMap((q) => q ?? []).flatMap((q) => [q.questionMedia, q.answerMedia]).flatMap((m) => (m ? [m.id] : []));
  }
}
