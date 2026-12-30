import {
  CLOSE_CODE_TAKEN, Game, Peer, ROOM_CODE_LENGTH, openSignal, parseToGm, randomCode,
  type SignalData, type SignalSocket, type ToGm, type ToPlayer,
} from "@snippet-quiz/shared";
import type { Prepared } from "./questions.ts";

export const SIGNALING_URL: string = import.meta.env.VITE_SIGNALING_URL ?? "http://localhost:8787";
const RETRY_MS = 2000;
const MAX_LINKS = 24;

/** A connection to one browser. It belongs to a player only after a successful join. */
interface Link { peer: Peer; playerId: string | null; sent: Set<string>; have: Set<string> }

/** Runs a session: the only place that connects the game rules with the network. */
export class Host {
  readonly game: Game;
  code = randomCode(ROOM_CODE_LENGTH);
  online = false;
  /** People whose browser could not connect since the session was opened. */
  failedConnections = 0;
  version = 0;
  private secret = randomCode(32);
  private signal: SignalSocket | null = null;
  private links = new Map<string, Link>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly prepared: Prepared) {
    this.game = new Game(prepared.questions, { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false });
  }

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
        if (closeCode === CLOSE_CODE_TAKEN) this.code = randomCode(ROOM_CODE_LENGTH);
        this.notify();
        this.retry = setTimeout(() => this.open(), closeCode === CLOSE_CODE_TAKEN ? 0 : RETRY_MS);
      },
    });
  }

  /** Ends the session for everyone and releases its resources. */
  close() {
    clearTimeout(this.retry);
    clearTimeout(this.timer);
    this.signal?.close();
    const links = [...this.links.values()];
    this.links.clear();
    for (const link of links) link.peer.send({ t: "ended" } satisfies ToPlayer);
    // The delay lets the message out before the connections close.
    setTimeout(() => links.forEach((link) => link.peer.close()), 1000);
    for (const url of this.prepared.urls.values()) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }

  /** Applies a Game Master's decision and shows everyone the result. */
  act(change: (game: Game) => void) { change(this.game); this.publish(); }

  removePlayer(id: string) {
    for (const [socket, link] of this.links) if (link.playerId === id) { link.peer.close(); this.links.delete(socket); }
    this.act((game) => game.remove(id));
  }

  /** How many of the items for the given question a player already has. */
  isReady(playerId: string, questionIndex: number): boolean {
    const question = this.game.questions[questionIndex];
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
