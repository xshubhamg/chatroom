import { Elysia } from "elysia";
import { nanoid } from "nanoid";
import { z } from "zod";

import { ROOM_TTL_SECONDS } from "@/lib/constants";
import { getRedis } from "@/lib/redis";
import {
  getMessages,
  getOnlineUsers,
  getTtl,
  getTypingUsers,
  markRead,
  messagesKey,
  metaKey,
  presenceKey,
  registerUsername,
  saveMessage,
  touchRoom,
  typingKey,
} from "@/lib/room";
import { authMiddleware } from "./auth";

/* ── validation ─────────────────────────────────────────── */

const usernameSchema = z.string().trim().min(1).max(32);
const messageSchema = z.object({
  id: z.string().max(64).optional(),
  content: z.string().trim().min(1).max(2000),
  username: usernameSchema,
});

/* ── public room routes ─────────────────────────────────── */

export const rooms = new Elysia({ prefix: "/rooms" })
  .post("/create", async () => {
    const roomId = nanoid();
    const redis = getRedis();

    await redis.hset(metaKey(roomId), {
      connected: [],
      usernames: {},
      createdAt: Date.now(),
    });
    await redis.expire(metaKey(roomId), ROOM_TTL_SECONDS);

    return { roomId };
  });

/* ── authenticated per-room routes ──────────────────────── */

export const roomActions = new Elysia({ prefix: "/rooms/:roomId" })
  .use(authMiddleware)

  // Full snapshot — used for initial load and as a polling fallback.
  .get("/state", async ({ auth }) => {
    const [messages, onlineUsers, typingUsers, ttl] = await Promise.all([
      getMessages(auth.roomId),
      getOnlineUsers(auth.roomId),
      getTypingUsers(auth.roomId),
      getTtl(auth.roomId),
    ]);
    return { messages, onlineUsers, typingUsers, ttl };
  })

  // Send a chat message. Client supplies a nanoid so its optimistic
  // copy matches the broadcast echo exactly (deduped by id).
  .post(
    "/messages",
    async ({ auth, body }) => {
      const username = await registerUsername(
        auth.roomId,
        auth.token,
        body.username,
        auth.meta,
      );
      const message = await saveMessage(
        auth.roomId,
        body.id ?? nanoid(),
        body.content,
        username,
      );
      const ttl = await getTtl(auth.roomId);
      await touchRoom(auth.roomId);
      if (ttl > 0) {
        await getRedis().expire(messagesKey(auth.roomId), ttl);
      }
      return { message };
    },
    { body: messageSchema },
  )

  // Typing indicator. `typing: true` refreshes the inactivity timer;
  // entries auto-expire server-side after a few seconds.
  .post(
    "/typing",
    async ({ auth, body }) => {
      const redis = getRedis();
      const username = await registerUsername(
        auth.roomId,
        auth.token,
        body.username,
        auth.meta,
      );
      if (body.typing) {
        await redis.hset(typingKey(auth.roomId), { [username]: Date.now() });
        await redis.expire(typingKey(auth.roomId), 15);
        await touchRoom(auth.roomId);
      } else {
        await redis.hdel(typingKey(auth.roomId), username);
      }
      return { ok: true };
    },
    {
      body: z.object({ username: usernameSchema, typing: z.boolean() }),
    },
  )

  // Read receipt for a single message.
  .post(
    "/read",
    async ({ auth, body }) => {
      const username = await registerUsername(
        auth.roomId,
        auth.token,
        body.username,
        auth.meta,
      );
      const updated = await markRead(auth.roomId, body.messageId, username);
      return { ok: true, updated };
    },
    {
      body: z.object({ messageId: z.string().min(1), username: usernameSchema }),
    },
  )

  // Presence heartbeat (every ~15s from the client). Does NOT refresh
  // the room TTL — an idle open tab must not keep a room alive forever.
  .post(
    "/heartbeat",
    async ({ auth, body }) => {
      const redis = getRedis();
      const username = await registerUsername(
        auth.roomId,
        auth.token,
        body.username,
        auth.meta,
      );
      await redis.hset(presenceKey(auth.roomId), {
        [auth.token]: { username, ts: Date.now() },
      });
      const ttl = await getTtl(auth.roomId);
      if (ttl > 0) {
        await redis.expire(presenceKey(auth.roomId), ttl);
      }
      return { ok: true };
    },
    { body: z.object({ username: usernameSchema }) },
  )

  // Immediate self-destruct. Stream pollers observe the missing meta
  // key and emit `destroyed` to every connected client.
  .delete("/destroy", async ({ auth }) => {
    const redis = getRedis();
    await redis.del(
      metaKey(auth.roomId),
      messagesKey(auth.roomId),
      typingKey(auth.roomId),
      presenceKey(auth.roomId),
    );
    return { ok: true };
  });

/* ── app ────────────────────────────────────────────────── */

export const dynamic = "force-dynamic";

export const app = new Elysia({ prefix: "/api" })
  .use(rooms)
  .use(roomActions);

export const GET = app.fetch;
export const POST = app.fetch;
export const DELETE = app.fetch;
