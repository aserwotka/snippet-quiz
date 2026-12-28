import { DurableObject } from "cloudflare:workers";

interface Env { ROOMS: DurableObjectNamespace<Room> }

const CLOSE_BAD_REQUEST = 4000;
const CLOSE_CODE_TAKEN = 4009;
const CLOSE_ROOM_FULL = 4029;
const MAX_MESSAGE = 32 * 1024;
// Above 8 players, because reconnecting players may briefly hold two sockets.
const MAX_WAITING_PLAYERS = 24;
const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1000;

type Attachment = { role: "new" | "gm" | "player"; id: string };

/**
 * Introduces players to the Game Master of one session and forwards WebRTC handshakes.
 * It never sees questions, media or scores: those go directly between the computers.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime, so idle connections do not wake the object up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role: "new", id: crypto.randomUUID() } satisfies Attachment);
    if (this.ctx.getWebSockets().length > MAX_WAITING_PLAYERS + 1) server.close(CLOSE_ROOM_FULL, "room full");
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const me = ws.deserializeAttachment() as Attachment;
    const message = parse(raw);
    if (!message) return ws.close(CLOSE_BAD_REQUEST, "bad message");

    if (me.role === "new") {
      if (message.t === "gm") return this.registerGm(ws, me, message.secret);
      if (message.t !== "player") return ws.close(CLOSE_BAD_REQUEST, "expected a role");
      ws.serializeAttachment({ ...me, role: "player" } satisfies Attachment);
      const gm = this.gm();
      if (!gm) return send(ws, { t: "no_gm" });
      send(ws, { t: "ready" });
      return send(gm, { t: "peer", from: me.id });
    }

    if (message.t !== "signal") return;
    const target = me.role === "gm" ? this.find("player", message.to) : this.gm();
    if (target) send(target, { t: "signal", from: me.id, data: message.data });
  }

  private async registerGm(ws: WebSocket, me: Attachment, secret: unknown) {
    if (typeof secret !== "string" || secret.length < 16 || secret.length > 100) return ws.close(CLOSE_BAD_REQUEST, "bad secret");
    const owner = await this.ctx.storage.get<string>("secret");
    if (owner !== undefined && owner !== secret) return ws.close(CLOSE_CODE_TAKEN, "code taken");
    if (owner === undefined) {
      await this.ctx.storage.put("secret", secret);
      await this.ctx.storage.setAlarm(Date.now() + ROOM_LIFETIME_MS);
    }
    this.gm()?.close(1000, "replaced");
    ws.serializeAttachment({ ...me, role: "gm" } satisfies Attachment);
    send(ws, { t: "ready" });
  }

  /** Frees the code. A Game Master who is still connected keeps it for another day. */
  override async alarm(): Promise<void> {
    if (this.gm()) await this.ctx.storage.setAlarm(Date.now() + ROOM_LIFETIME_MS);
    else await this.ctx.storage.deleteAll();
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ }
  }

  private gm() { return this.find("gm"); }

  private find(role: Attachment["role"], id?: unknown): WebSocket | undefined {
    return this.ctx.getWebSockets().find((ws) => {
      const other = ws.deserializeAttachment() as Attachment;
      return ws.readyState === WebSocket.OPEN && other.role === role && (role === "gm" || other.id === id);
    });
  }
}

function send(ws: WebSocket, message: object) {
  try { ws.send(JSON.stringify(message)); } catch { /* the other side has just left */ }
}

function parse(raw: string | ArrayBuffer): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch { return null; }
}

export default {
  async fetch(request, env): Promise<Response> {
    const code = /^\/ws\/([A-Z0-9]{5})$/.exec(new URL(request.url).pathname)?.[1];
    if (!code) return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
} satisfies ExportedHandler<Env>;
