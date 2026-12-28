/** Messages between a client and the signalling service. `data` is opaque to the service. */
export type SignalIn =
  | { t: "ready" }
  | { t: "peer"; from: string }
  | { t: "signal"; from: string; data: SignalData }
  | { t: "no_gm" };

export type SignalData = { sdp: RTCSessionDescriptionInit } | { ice: RTCIceCandidateInit | null };

export const CLOSE_CODE_TAKEN = 4009;
export const CLOSE_ROOM_FULL = 4029;

export interface SignalSocket { send(data: SignalData, to?: string): void; close(): void }

interface Options {
  baseUrl: string;
  code: string;
  /** Present only for the Game Master: proves ownership of the room when reconnecting. */
  secret?: string;
  onMessage(message: SignalIn): void;
  onClose(code: number): void;
}

export function openSignal({ baseUrl, code, secret, onMessage, onClose }: Options): SignalSocket {
  const url = new URL(`/ws/${code}`, baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url);
  let closed = false;
  // Answered by the service without waking it up; keeps idle connections open.
  const ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
  ws.onopen = () => ws.send(JSON.stringify(secret ? { t: "gm", secret } : { t: "player" }));
  ws.onmessage = (event) => { if (event.data !== "pong") onMessage(JSON.parse(event.data)); };
  ws.onclose = (event) => { clearInterval(ping); if (!closed) onClose(event.code); };
  return {
    send(data, to) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "signal", to, data })); },
    close() { closed = true; clearInterval(ping); ws.close(); },
  };
}
