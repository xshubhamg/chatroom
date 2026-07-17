import { serve, upgradeWebSocket } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { Redis } from "@upstash/redis";
import { nanoid } from "nanoid";
import type { WSContext } from "hono/ws";
import type { ChatMessage, ClientMessage, ServerMessage } from "../src/lib/types";
import { ROOM_TTL_SECONDS, WS_PORT } from "../src/lib/constants";

// ── Redis client (standalone process, not shared with Next.js) ──
const redis = Redis.fromEnv();

// ── Connection tracking ──
type WsHandle = {
  ws: WSContext;
  username: string;
};
const rooms = new Map<string, Map<string, WsHandle>>();

// ── Helpers ──
function send(ws: WSContext, msg: ServerMessage) {
  ws.send(JSON.stringify(msg));
}

function onlineUsers(roomId: string): string[] {
  const room = rooms.get(roomId);
  if (!room) return [];
  const names = new Set<string>();
  for (const entry of room.values()) names.add(entry.username);
  return [...names];
}

function broadcast(roomId: string, payload: string, excludeToken?: string) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const [token, entry] of room) {
    if (excludeToken && token === excludeToken) continue;
    try {
      entry.ws.send(payload);
    } catch (e) {
      console.error(`Failed to send message to token ${token} in room ${roomId}`, e);
    }
  }
}

// ── Hono server setup ──
const app = new Hono();

// Event handlers factory
function getWsHandlers(roomId: string, token: string, username: string) {
  return {
    onOpen(event: any, ws: WSContext) {
      void handleOpen(ws, roomId, token, username);
    },
    onMessage(event: any, ws: WSContext) {
      void handleMessage(ws, event.data, roomId, token, username);
    },
    onClose(event: any, ws: WSContext) {
      void handleClose(ws, roomId, token, username);
    },
  };
}

// Route for Vercel Serverless (rewritten path)
app.get(
  "/api/ws",
  upgradeWebSocket((c) => {
    const roomId = c.req.query("roomId") ?? "";
    const token = c.req.query("token") ?? "";
    const username = c.req.query("username") ?? "";
    return getWsHandlers(roomId, token, username);
  })
);

// Route for Local Dev (direct connection)
app.get(
  "/ws/:roomId",
  upgradeWebSocket((c) => {
    const roomId = c.req.param("roomId") ?? "";
    const token = c.req.query("token") ?? "";
    const username = c.req.query("username") ?? "";
    return getWsHandlers(roomId, token, username);
  })
);

// ── Open handler ──
async function handleOpen(ws: WSContext, roomId: string, token: string, username: string) {
  try {
    // 1. Validate room exists
    const meta = await redis.hgetall<{
      connected: string[];
      createdAt: number;
    }>(`meta:${roomId}`);

    if (!meta || !meta.connected) {
      send(ws, { type: "error", message: "Room not found" });
      ws.close();
      return;
    }

    // 2. Validate token is in the connected array
    const connectedTokens: string[] = Array.isArray(meta.connected)
      ? meta.connected
      : JSON.parse(meta.connected as unknown as string);

    if (!connectedTokens.includes(token)) {
      send(ws, { type: "error", message: "Invalid token" });
      ws.close();
      return;
    }

    // 3. Get room TTL
    const ttl = await redis.ttl(`meta:${roomId}`);

    // 4. Get existing messages
    const rawMessages = await redis.hgetall<Record<string, ChatMessage>>(
      `messages:${roomId}`
    );
    const messages: ChatMessage[] = rawMessages
      ? Object.values(rawMessages).sort((a, b) => a.timestamp - b.timestamp)
      : [];

    // 5. Track connection (close old one if exists)
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Map());
    }
    const room = rooms.get(roomId)!;

    const existing = room.get(token);
    if (existing) {
      console.log(
        `⚠️  Closing stale connection for token=${token} in room=${roomId}`
      );
      try {
        existing.ws.close();
      } catch {
        // already closed
      }
    }

    room.set(token, { ws, username });

    // 6. Build online users
    const users = onlineUsers(roomId);

    // 7. Send init to this client
    send(ws, {
      type: "init",
      ttl: ttl > 0 ? ttl : ROOM_TTL_SECONDS,
      messages,
      onlineUsers: users,
    });

    // 8. Broadcast user-joined to others
    broadcast(
      roomId,
      JSON.stringify({ type: "user-joined", username } satisfies ServerMessage),
      token
    );
    broadcast(
      roomId,
      JSON.stringify({
        type: "system",
        content: `${username} has connected`,
        timestamp: Date.now(),
      } satisfies ServerMessage),
      token
    );

    console.log(`✅ ${username} connected to room ${roomId}`);
  } catch (err) {
    console.error("❌ Error in open handler:", err);
    send(ws, { type: "error", message: "Internal server error" });
    ws.close();
  }
}

// ── Message handler ──
async function handleMessage(
  ws: WSContext,
  raw: string | Blob | ArrayBuffer,
  roomId: string,
  token: string,
  username: string
) {
  let data: ClientMessage;
  try {
    const rawStr = typeof raw === "string" ? raw : new TextDecoder().decode(raw as ArrayBuffer);
    data = JSON.parse(rawStr) as ClientMessage;
  } catch {
    send(ws, { type: "error", message: "Invalid JSON" });
    return;
  }

  try {
    switch (data.type) {
      case "message": {
        const msg: ChatMessage = {
          id: nanoid(),
          content: data.content,
          username: data.username,
          timestamp: Date.now(),
          readBy: [data.username],
        };

        // Persist to Redis
        await redis.hset(`messages:${roomId}`, { [msg.id]: msg });
        // Match TTL to room
        const ttl = await redis.ttl(`meta:${roomId}`);
        if (ttl > 0) {
          await redis.expire(`messages:${roomId}`, ttl);
        }

        const payload = JSON.stringify({
          type: "message",
          message: msg,
        } satisfies ServerMessage);

        // Broadcast to all (publish to others + send to self)
        broadcast(roomId, payload, token);
        ws.send(payload);
        break;
      }

      case "typing": {
        broadcast(
          roomId,
          JSON.stringify({
            type: "typing",
            username: data.username,
          } satisfies ServerMessage),
          token
        );
        break;
      }

      case "stop-typing": {
        broadcast(
          roomId,
          JSON.stringify({
            type: "stop-typing",
            username: data.username,
          } satisfies ServerMessage),
          token
        );
        break;
      }

      case "read": {
        const rawMsg = await redis.hget<ChatMessage>(
          `messages:${roomId}`,
          data.messageId
        );
        if (rawMsg) {
          const message: ChatMessage =
            typeof rawMsg === "string" ? JSON.parse(rawMsg) : rawMsg;
          if (!message.readBy.includes(data.username)) {
            message.readBy.push(data.username);
            await redis.hset(`messages:${roomId}`, {
              [data.messageId]: message,
            });
          }
        }

        // Publish to others
        broadcast(
          roomId,
          JSON.stringify({
            type: "read",
            messageId: data.messageId,
            username: data.username,
          } satisfies ServerMessage),
          token
        );
        break;
      }

      case "destroy": {
        // Delete Redis keys
        await redis.del(`meta:${roomId}`, `messages:${roomId}`);

        // Broadcast destroyed to all
        const destroyPayload = JSON.stringify({
          type: "destroyed",
        } satisfies ServerMessage);
        broadcast(roomId, destroyPayload);

        // Close all connections for this room
        const room = rooms.get(roomId);
        if (room) {
          for (const [, entry] of room) {
            try {
              entry.ws.close();
            } catch {
              // already closed
            }
          }
          rooms.delete(roomId);
        }

        console.log(`🗑️  Room ${roomId} destroyed`);
        break;
      }

      default: {
        send(ws, { type: "error", message: "Unknown message type" });
      }
    }
  } catch (err) {
    console.error("❌ Error in message handler:", err);
    send(ws, { type: "error", message: "Failed to process message" });
  }
}

// ── Close handler ──
async function handleClose(ws: WSContext, roomId: string, token: string, username: string) {
  const room = rooms.get(roomId);
  if (!room) return;

  const entry = room.get(token);
  if (!entry) return;

  // 1. Remove from tracking
  room.delete(token);

  // 2. Broadcast user-left and system message
  broadcast(
    roomId,
    JSON.stringify({ type: "user-left", username } satisfies ServerMessage),
    token
  );
  broadcast(
    roomId,
    JSON.stringify({
      type: "system",
      content: `${username} has disconnected`,
      timestamp: Date.now(),
    } satisfies ServerMessage),
    token
  );

  // 3. Clean up empty room
  if (room.size === 0) {
    rooms.delete(roomId);
  }

  console.log(`👋 ${username} disconnected from room ${roomId}`);
}

// Start Node server
const wss = new WebSocketServer({ noServer: true });
const port = process.env.PORT ? parseInt(process.env.PORT) : WS_PORT;

const server = serve({
  fetch: app.fetch,
  port,
  websocket: { server: wss },
});

console.log(`🚀 WebSocket server running on http://localhost:${port}`);

export default server;
