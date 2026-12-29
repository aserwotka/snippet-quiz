import type { MediaHeader } from "./protocol.ts";
import type { SignalData } from "./signaling.ts";

export const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }, { urls: "stun:stun.l.google.com:19302" }];

const CHUNK = 16 * 1024;
// Small enough for control messages to overtake media, large enough to fill the link.
const BUFFER_HIGH = 1024 * 1024;
const BUFFER_LOW = 256 * 1024;
const MAX_MEDIA_BYTES = 200 * 1024 * 1024;

export type PeerFailure = "blocked" | "unreachable";

export interface PeerEvents {
  signal(data: SignalData): void;
  open(): void;
  message(raw: unknown): void;
  media?(id: string, bytes: Uint8Array<ArrayBuffer>): void;
  /** `blocked`: this browser offered no address at all, which means WebRTC is disabled (VPN, privacy settings). */
  failed(reason: PeerFailure): void;
  closed(): void;
}

/** One direct connection: a control channel for game messages and a separate one for media. */
export class Peer {
  private pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private control: RTCDataChannel;
  private mediaChannel: RTCDataChannel;
  private pendingIce: (RTCIceCandidateInit | null)[] = [];
  private sending: Promise<void> = Promise.resolve();
  private candidates = 0;
  private opened = false;
  private done = false;
  private timeout: ReturnType<typeof setTimeout>;

  constructor(private events: PeerEvents, timeoutMs = 25_000) {
    // Both sides declare the same channels, so no extra negotiation is needed.
    this.control = this.pc.createDataChannel("control", { negotiated: true, id: 0 });
    this.mediaChannel = this.pc.createDataChannel("media", { negotiated: true, id: 1 });
    this.mediaChannel.binaryType = "arraybuffer";
    this.mediaChannel.bufferedAmountLowThreshold = BUFFER_LOW;
    this.timeout = setTimeout(() => this.fail(), timeoutMs);

    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate?.candidate) this.candidates++;
      events.signal({ ice: candidate?.toJSON() ?? null });
    };
    this.pc.onicegatheringstatechange = () => {
      if (this.pc.iceGatheringState === "complete" && this.candidates === 0) this.fail();
    };
    this.pc.onconnectionstatechange = () => { if (this.pc.connectionState === "failed") this.fail(); };
    const onOpen = () => {
      if (this.opened || this.control.readyState !== "open" || this.mediaChannel.readyState !== "open") return;
      this.opened = true;
      clearTimeout(this.timeout);
      events.open();
    };
    this.control.onopen = this.mediaChannel.onopen = onOpen;
    this.control.onmessage = ({ data }) => events.message(data);
    this.control.onclose = this.mediaChannel.onclose = () => this.finish();
    this.receiveMedia();
  }

  async offer() {
    await this.pc.setLocalDescription();
    this.events.signal({ sdp: this.pc.localDescription!.toJSON() });
  }

  async handleSignal(data: SignalData) {
    if (this.done) return;
    if ("sdp" in data) {
      await this.pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === "offer") {
        await this.pc.setLocalDescription();
        this.events.signal({ sdp: this.pc.localDescription!.toJSON() });
      }
      for (const ice of this.pendingIce.splice(0)) await this.addIce(ice);
    } else if (this.pc.remoteDescription) await this.addIce(data.ice);
    else this.pendingIce.push(data.ice);
  }

  private async addIce(ice: RTCIceCandidateInit | null) {
    // One unusable candidate must not break the connection.
    try { await this.pc.addIceCandidate(ice ?? undefined); } catch (error) { console.warn("ICE candidate ignored", error); }
  }

  send(message: object) {
    if (this.control.readyState === "open") this.control.send(JSON.stringify(message));
  }

  /** Items are loaded and sent one after another, in the order of calls. */
  sendMedia(id: string, load: () => Promise<Uint8Array<ArrayBuffer>>): Promise<void> {
    const job = this.sending.then(async () => {
      const ch = this.mediaChannel;
      if (ch.readyState !== "open") return;
      const bytes = await load();
      if (ch.readyState !== "open") return;
      ch.send(JSON.stringify({ id, size: bytes.length } satisfies MediaHeader));
      for (let at = 0; at < bytes.length; at += CHUNK) {
        if (ch.bufferedAmount > BUFFER_HIGH) await this.drained();
        if (ch.readyState !== "open") return;
        ch.send(bytes.subarray(at, at + CHUNK));
      }
    });
    // One missing item must not stop the following ones.
    this.sending = job.catch(() => {});
    return job;
  }

  private drained() {
    return new Promise<void>((resolve) => {
      const ch = this.mediaChannel;
      const finish = () => { ch.removeEventListener("bufferedamountlow", finish); ch.removeEventListener("close", finish); resolve(); };
      ch.addEventListener("bufferedamountlow", finish);
      ch.addEventListener("close", finish);
    });
  }

  private receiveMedia() {
    let current: { id: string; bytes: Uint8Array<ArrayBuffer>; got: number } | null = null;
    this.mediaChannel.onmessage = ({ data }) => {
      if (!this.events.media) return;
      if (typeof data === "string") {
        const header = JSON.parse(data) as MediaHeader;
        if (!(header.size > 0 && header.size <= MAX_MEDIA_BYTES)) return this.close();
        current = { id: header.id, bytes: new Uint8Array(header.size), got: 0 };
        return;
      }
      if (!current) return;
      const chunk = new Uint8Array(data as ArrayBuffer);
      if (current.got + chunk.length > current.bytes.length) return this.close();
      current.bytes.set(chunk, current.got);
      current.got += chunk.length;
      if (current.got === current.bytes.length) { this.events.media(current.id, current.bytes); current = null; }
    };
  }

  private fail() {
    if (this.done) return;
    // A failure after opening is an ordinary disconnect.
    const { opened } = this;
    const reason: PeerFailure = this.pc.iceGatheringState === "complete" && this.candidates === 0 ? "blocked" : "unreachable";
    this.close();
    if (opened) this.events.closed(); else this.events.failed(reason);
  }

  private finish() {
    if (this.done) return;
    this.close();
    this.events.closed();
  }

  /** Closes silently: no further events are raised. */
  close() {
    this.done = true;
    clearTimeout(this.timeout);
    this.pc.close();
  }
}
