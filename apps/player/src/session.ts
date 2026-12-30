import {
  CLOSE_ROOM_FULL, Peer, decryptMedia, openSignal,
  type Cell, type JoinError, type MediaRef, type PlayerView, type SignalSocket, type ToGm, type ToPlayer,
} from "@snippet-quiz/shared";

export type Problem = "no_gm" | "blocked" | "unreachable" | "offline" | "room_full" | "replaced" | "ended" | "saved" | JoinError;

export interface SessionState {
  status: "idle" | "connecting" | "joined" | "reconnecting";
  problem: Problem | null;
  view: PlayerView | null;
  key: string | null;
  urls: ReadonlyMap<string, string>;
}

export interface Identity { key?: string; nick?: string; avatar?: string }

const INITIAL: SessionState = { status: "idle", problem: null, view: null, key: null, urls: new Map() };
const RETRY_MS = 2000;
const storageKey = (code: string) => `snippet-quiz:key:${code}`;

// Private browsing may forbid storage; the key is then only shown on the screen.
export const savedKey = (code: string) => { try { return localStorage.getItem(storageKey(code)); } catch { return null; } };
const forgetKey = (code: string) => { try { localStorage.removeItem(storageKey(code)); } catch { /* see above */ } };
const saveKey = (code: string, key: string) => { try { localStorage.setItem(storageKey(code), key); } catch { /* see above */ } };

/** The player's side of one game session, including reconnecting. */
export class Session {
  state = INITIAL;
  private listeners = new Set<() => void>();
  private signal: SignalSocket | null = null;
  private peer: Peer | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private encrypted = new Map<string, Uint8Array<ArrayBuffer>>();
  private code = "";
  private identity: Identity = {};
  /** When the current question appeared on this screen. */
  private shownAt = 0;

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getState = () => this.state;
  private set(patch: Partial<SessionState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach((l) => l()); }

  join(code: string, identity: Identity) {
    this.code = code;
    this.identity = identity;
    this.set({ status: "connecting", problem: null });
    this.connect();
  }

  /** Returns to the start page. After a finished game nothing about it is kept. */
  leave() {
    const finished = this.state.view?.phase === "summary";
    this.reset(null);
    if (!finished) return;
    forgetKey(this.code);
    history.replaceState(null, "", location.pathname);
  }

  private reset(problem: Problem | null) {
    this.drop();
    for (const url of this.state.urls.values()) URL.revokeObjectURL(url);
    this.encrypted.clear();
    this.set({ ...INITIAL, problem });
  }

  buzz() { if (this.state.view) this.send({ t: "buzz", question: this.state.view.number - 1 }); }
  choose(option: number) {
    if (this.state.view) this.send({ t: "choose", question: this.state.view.number - 1, option, ms: Math.round(performance.now() - this.shownAt) });
  }
  pick(cell: Cell | null) { if (this.state.view) this.send({ t: "pick", question: this.state.view.number - 1, cell }); }
  private send(message: ToGm) { this.peer?.send(message); }

  private connect() {
    this.drop();
    let peer: Peer | null = null;
    const signal = this.signal = openSignal({
      baseUrl: location.origin, code: this.code,
      onMessage: (message) => {
        if (message.t === "no_gm") return this.lost("no_gm");
        if (message.t !== "signal") return;
        peer ??= this.peer = this.createPeer(signal);
        peer.handleSignal(message.data).catch((error) => { console.error(error); this.lost("unreachable"); });
      },
      onClose: (closeCode) => { if (!peer) this.lost(closeCode === CLOSE_ROOM_FULL ? "room_full" : "offline"); },
    });
    // Covers a Game Master who is registered but does not respond.
    this.retry = setTimeout(() => { if (!peer) this.lost("no_gm"); }, 10_000);
  }

  private createPeer(signal: SignalSocket): Peer {
    return new Peer({
      signal: (data) => signal.send(data),
      open: () => { signal.close(); this.send({ t: "join", ...this.identity, have: [...this.encrypted.keys()] }); },
      message: (raw) => this.receive(JSON.parse(raw as string) as ToPlayer),
      media: (id, bytes) => { this.encrypted.set(id, bytes); this.send({ t: "have", id }); void this.unlock(); },
      failed: (reason) => this.lost(reason),
      closed: () => this.lost("offline"),
    });
  }

  private receive(message: ToPlayer) {
    if (message.t === "view") {
      const previous = this.state.view;
      if (message.view.phase === "question" && (previous?.phase === "countdown" || previous?.number !== message.view.number)) this.shownAt = performance.now();
      this.forgetFinished(message.view); this.set({ view: message.view });
      void this.unlock();
    }
    if (message.t === "welcome") {
      this.identity = { key: message.key };
      saveKey(this.code, message.key);
      // The address leads back to this game, also when the code was typed by hand.
      history.replaceState(null, "", `#${this.code}`);
      this.set({ status: "joined", problem: null, key: message.key });
    }
    if (message.t === "rejected") this.stop(message.reason);
    if (message.t === "replaced") this.stop("replaced");
    if (message.t === "ended") {
      // The final scores stay on the screen until the player leaves.
      if (this.state.view?.phase === "summary") return this.drop();
      if (message.saved) return this.reset("saved");
      forgetKey(this.code);
      this.reset("ended");
    }
  }

  /** Releases the media of the previous question: films would fill the memory during a long game. */
  private forgetFinished(next: PlayerView) {
    const { view } = this.state;
    if (!view || view.number === next.number) return;
    const urls = new Map(this.state.urls);
    for (const media of [view.question?.media, view.answer?.media]) {
      if (!media) continue;
      const url = urls.get(media.id);
      if (url) URL.revokeObjectURL(url);
      urls.delete(media.id);
      this.encrypted.delete(media.id);
    }
    this.set({ urls });
  }

  /** Decrypts whatever the current view allows to be shown. */
  private async unlock() {
    const { view } = this.state;
    for (const media of [view?.question?.media, view?.answer?.media]) if (media) await this.decrypt(media);
  }

  private async decrypt({ id, key }: MediaRef) {
    const bytes = this.encrypted.get(id);
    if (!bytes || this.state.urls.has(id)) return;
    const blob = await decryptMedia(bytes, key);
    if (!this.state.urls.has(id)) this.set({ urls: new Map(this.state.urls).set(id, URL.createObjectURL(blob)) });
  }

  /** Before joining, problems are shown to the player. Afterwards we keep trying to return. */
  private lost(problem: Problem) {
    if (this.state.status !== "joined" && this.state.status !== "reconnecting") return this.stop(problem);
    this.drop();
    if (this.state.view?.phase === "summary") return;
    this.set({ status: "reconnecting", problem });
    this.retry = setTimeout(() => this.connect(), RETRY_MS);
  }

  private stop(problem: Problem) { this.drop(); this.set({ status: "idle", problem }); }

  private drop() {
    clearTimeout(this.retry);
    this.signal?.close();
    this.peer?.close();
    this.signal = this.peer = null;
  }
}
