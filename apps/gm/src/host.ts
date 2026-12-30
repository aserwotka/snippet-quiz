import {
  CLOSE_CODE_TAKEN, Game, Peer, ROOM_CODE_LENGTH, openSignal, parseToGm, randomCode,
  type SignalData, type SignalSocket, type ToGm, type ToPlayer,
} from "@snippet-quiz/shared";
import { api, type SavedSession, type SessionQuestion } from "./api.ts";
import { Autosave, type SaveStatus } from "./autosave.ts";
import type { Prepared } from "./questions.ts";
import { toEntry, type SessionPlan } from "./sessions.ts";

export const SIGNALING_URL: string = import.meta.env.VITE_SIGNALING_URL ?? "http://localhost:8787";
const RETRY_MS = 2000;
const MAX_LINKS = 24;

/** A connection to one browser. It belongs to a player only after a successful join. */
interface Link { peer: Peer; playerId: string | null; sent: Set<string>; have: Set<string> }

/** Runs a session: the only place that connects the game rules with the network. */
export class Host {
  readonly game: Game;
  code: string;
  online = false;
  /** People whose browser could not connect since the session was opened. */
  failedConnections = 0;
  version = 0;
  /** The session is on the disk, or soon will be: that starts with the first player. */
  saved: boolean;
  saveStatus: SaveStatus = "saved";
  private lastSaved = "";
  private readonly autosave: Autosave<SavedSession>;
  private readonly name: string;
  /** Questions still to be played when the session was opened. */
  private readonly items: SessionPlan["items"];
  /** All questions of the session, also the played ones. */
  private readonly entries: SessionQuestion[];
  private secret: string;
  private signal: SignalSocket | null = null;
  private links = new Map<string, Link>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor({ id, name, items, previous }: SessionPlan, readonly prepared: Prepared) {
    this.game = new Game(prepared.questions, previous?.settings ?? { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false }, undefined, previous);
    this.name = name;
    this.items = items;
    this.entries = [...(previous?.questions.slice(0, previous.completed) ?? []), ...items.map(toEntry)];
    // The same code and secret as before, so that the players' links still work.
    this.code = previous?.code ?? randomCode(ROOM_CODE_LENGTH);
    this.secret = previous?.secret ?? randomCode(32);
    this.saved = previous !== null;
    this.autosave = new Autosave((session) => api.saveSession(id, session), (status) => { this.saveStatus = status; this.notify(); });
  }

  /** Saves the session if anything worth keeping has changed. */
  private save() {
    this.saved ||= this.game.players.length > 0;
    if (!this.saved) return;
    const session: SavedSession = { name: this.name, code: this.code, secret: this.secret, settings: { ...this.game.settings }, ...this.game.progress, questions: this.entries };
    const text = JSON.stringify(session);
    if (text === this.lastSaved) return;
    this.lastSaved = text;
    this.autosave.schedule(session);
  }

  /** Difficulty of the current question. */
  get level() { return this.items[this.game.index - (this.entries.length - this.items.length)]!.level; }

  retrySaving() { void this.autosave.flush(); }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;
  private notify() { this.version++; this.listeners.forEach((l) => l()); }

  open() {
    clearTimeout(this.retry);
    this.signal?.close();
    this.signal = openSignal({
      baseUrl: SIGNALING_URL, code: this.code, secret: this.secret,
      onMessage: (message) => {
        if (message.t === "ready") { this.online = true; this.notify(); }
        if (message.t === "peer") this.connect(message.from);
        if (message.t === "signal") this.handleSignal(message.from, message.data);
      },
      onClose: (closeCode) => {
        this.online = false;
        if (closeCode === CLOSE_CODE_TAKEN) { this.code = randomCode(ROOM_CODE_LENGTH); this.save(); }
        this.notify();
        this.retry = setTimeout(() => this.open(), closeCode === CLOSE_CODE_TAKEN ? 0 : RETRY_MS);
      },
    });
  }

  /** Ends the session for everyone, releases its resources and waits until it is saved. */
  async close() {
    clearTimeout(this.retry);
    clearTimeout(this.timer);
    this.signal?.close();
    const links = [...this.links.values()];
    this.links.clear();
    for (const link of links) link.peer.send({ t: "ended", saved: this.saved && this.game.progress.completed < this.game.total } satisfies ToPlayer);
    // The delay lets the message out before the connections close.
    setTimeout(() => links.forEach((link) => link.peer.close()), 1000);
    for (const url of this.prepared.urls.values()) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    // The Game Master was warned about a failure before leaving, so the window need not ask about it later.
    if (!(await this.autosave.flush())) document.documentElement.dataset.unsaved = "";
  }

  /** Applies a Game Master's decision and shows everyone the result. */
  act(change: (game: Game) => void) { change(this.game); this.publish(); }

  removePlayer(id: string) {
    for (const [socket, link] of this.links) if (link.playerId === id) { link.peer.close(); this.links.delete(socket); }
    this.act((game) => game.remove(id));
  }

  /** How many of the items for the given question a player already has. */
  isReady(playerId: string, questionIndex: number): boolean {
    const question = this.game.questionAt(questionIndex);
    if (!question) return true;
    const link = [...this.links.values()].find((l) => l.playerId === playerId);
    return !!link && [question.questionMedia, question.answerMedia].every((media) => !media || link.have.has(media.id));
  }

  private connect(from: string) {
    if (this.links.size >= MAX_LINKS) return;
    const peer = new Peer({
      signal: (data) => this.signal?.send(data, from),
      open: () => {},
      message: (raw) => { const message = parseToGm(raw); if (message) this.receive(from, message); },
      failed: () => { this.links.delete(from); this.failedConnections++; this.notify(); },
      closed: () => this.left(from),
    });
    this.links.set(from, { peer, playerId: null, sent: new Set(), have: new Set() });
    peer.offer().catch((error) => { console.error(error); peer.close(); this.links.delete(from); });
  }

  private handleSignal(from: string, data: SignalData) {
    this.links.get(from)?.peer.handleSignal(data).catch((error) => console.warn("Invalid signal", error));
  }

  private left(from: string) {
    const link = this.links.get(from);
    this.links.delete(from);
    if (!link?.playerId) return;
    this.game.disconnect(link.playerId);
    this.publish();
  }

  private receive(from: string, message: ToGm) {
    const link = this.links.get(from);
    if (!link) return;
    if (message.t === "join" && !link.playerId) return this.join(from, link, message);
    if (!link.playerId) return;
    if (message.t === "have" && link.sent.has(message.id)) { link.have.add(message.id); this.notify(); }
    if (message.t === "choose") {
      if (this.game.choose(link.playerId, message.question, message.option, message.ms)) this.publish();
      else this.sendView(link);
    }
    if (message.t === "buzz") {
      if (this.game.buzz(link.playerId, message.question)) this.publish();
      // Too late: a fresh view unlocks the button if the question is still open.
      else this.sendView(link);
    }
  }

  private join(from: string, link: Link, message: Extract<ToGm, { t: "join" }>) {
    const player = this.game.join(message);
    const say = (target: Link, text: ToPlayer) => target.peer.send(text);
    // The delay lets the message out before the connection closes.
    const dismiss = (socket: string, target: Link) => { this.links.delete(socket); setTimeout(() => target.peer.close(), 1000); };
    if (typeof player === "string") { say(link, { t: "rejected", reason: player }); return dismiss(from, link); }
    for (const [socket, other] of this.links) {
      if (other.playerId === player.id) { say(other, { t: "replaced" }); dismiss(socket, other); }
    }
    link.playerId = player.id;
    link.sent = new Set(message.have.filter((id) => this.prepared.media.has(id)));
    link.have = new Set(link.sent);
    say(link, { t: "welcome", key: player.key });
    this.publish();
  }

  private sendView(link: Link) {
    if (link.playerId) link.peer.send({ t: "view", view: this.game.viewFor(link.playerId) } satisfies ToPlayer);
  }

  private publish() {
    clearTimeout(this.timer);
    this.game.tick();
    const changesAt = this.game.nextChangeAt;
    if (changesAt !== null) this.timer = setTimeout(() => this.publish(), Math.max(0, changesAt - Date.now()));
    this.save();
    const wanted = this.game.wantedMedia();
    for (const link of this.links.values()) {
      if (!link.playerId) continue;
      this.sendView(link);
      for (const id of wanted) {
        if (link.sent.has(id)) continue;
        link.sent.add(id);
        link.peer.sendMedia(id, this.prepared.media.get(id)!).catch((error) => { console.error(error); link.sent.delete(id); });
      }
    }
    this.notify();
  }
}
