import { nanoid } from "nanoid";

import { ROOM_TTL_SECONDS } from "./constants";
import { getRedis } from "./redis";
import type { ChatMessage } from "./types";

/* ── key helpers ────────────────────────────────────────── */

export const metaKey = (roomId: string) => `meta:${roomId}`;
export const messagesKey = (roomId: string) => `messages:${roomId}`;
export const typingKey = (roomId: string) => `typing:${roomId}`;
export const presenceKey = (roomId: string) => `presence:${roomId}`;

/* ── stored shapes ──────────────────────────────────────── */

export interface RoomMeta {
  connected: string[];
  usernames: Record<string, string>;
  createdAt: number;
}

export interface PresenceEntry {
  username: string;
  ts: number;
}

/* ── normalizers (Upstash may return raw JSON strings) ──── */

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asRecord(value: unknown): Record<string, string> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, string>;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function asMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  if (typeof m.id !== "string" || typeof m.content !== "string") return null;
  return {
    id: m.id,
    content: m.content,
    username: typeof m.username === "string" ? m.username : "unknown",
    timestamp: typeof m.timestamp === "number" ? m.timestamp : Date.now(),
    readBy: asArray<string>(m.readBy),
  };
}

/* ── errors ─────────────────────────────────────────────── */

export class RoomError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "RoomError";
    this.status = status;
  }
}

/* ── reads ──────────────────────────────────────────────── */

export async function getMeta(roomId: string): Promise<RoomMeta | null> {
  const redis = getRedis();
  const meta = await redis.hgetall<Record<string, unknown>>(metaKey(roomId));
  // Upstash returns an empty object rather than null when the key expired.
  if (!meta || Object.keys(meta).length === 0) return null;
  return {
    connected: asArray<string>(meta.connected),
    usernames: asRecord(meta.usernames),
    createdAt: typeof meta.createdAt === "number" ? meta.createdAt : 0,
  };
}

export async function requireAuth(
  roomId: string,
  token: string | undefined,
): Promise<{ roomId: string; token: string; meta: RoomMeta }> {
  if (!roomId || !token) {
    throw new RoomError(401, "Missing room or session token.");
  }
  const meta = await getMeta(roomId);
  if (!meta) {
    throw new RoomError(404, "Room not found. It may have expired.");
  }
  if (!meta.connected.includes(token)) {
    throw new RoomError(403, "You are not a participant of this room.");
  }
  return { roomId, token, meta };
}

export async function getMessages(roomId: string): Promise<ChatMessage[]> {
  const redis = getRedis();
  const raw = await redis.hgetall<Record<string, unknown>>(messagesKey(roomId));
  if (!raw) return [];
  return Object.values(raw)
    .map(asMessage)
    .filter((m): m is ChatMessage => m !== null)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export async function getTypingUsers(roomId: string): Promise<string[]> {
  const redis = getRedis();
  const raw = await redis.hgetall<Record<string, unknown>>(typingKey(roomId));
  if (!raw) return [];
  const now = Date.now();
  return Object.entries(raw)
    .filter(([, ts]) => typeof ts === "number" && now - ts < 4000)
    .map(([username]) => username)
    .sort();
}

/** Users with a heartbeat in the last 35s (clients heartbeat every 15s). */
export async function getOnlineUsers(roomId: string): Promise<string[]> {
  const redis = getRedis();
  const raw = await redis.hgetall<Record<string, unknown>>(presenceKey(roomId));
  if (!raw) return [];
  const now = Date.now();
  const names = new Set<string>();
  for (const value of Object.values(raw)) {
    let entry: PresenceEntry | null = null;
    try {
      entry =
        typeof value === "string"
          ? (JSON.parse(value) as PresenceEntry)
          : (value as PresenceEntry);
    } catch {
      continue;
    }
    if (entry && typeof entry.username === "string" && now - entry.ts < 35000) {
      names.add(entry.username);
    }
  }
  return [...names].sort();
}

export async function getTtl(roomId: string): Promise<number> {
  const ttl = await getRedis().ttl(metaKey(roomId));
  return ttl > 0 ? ttl : 0;
}

/* ── writes ─────────────────────────────────────────────── */

/**
 * Refresh the inactivity timer. Called on real activity
 * (join, message, typing) — NOT on heartbeats or stream polls.
 */
export async function touchRoom(roomId: string): Promise<void> {
  const redis = getRedis();
  await redis.expire(metaKey(roomId), ROOM_TTL_SECONDS);
  await redis.expire(messagesKey(roomId), ROOM_TTL_SECONDS);
  await redis.expire(presenceKey(roomId), ROOM_TTL_SECONDS);
}

/**
 * Bind a username to a token. Usernames must be unique per room so
 * read receipts and presence can't be spoofed across participants.
 * Throws 409 when the name belongs to the *other* participant.
 */
export async function registerUsername(
  roomId: string,
  token: string,
  username: string,
  meta: RoomMeta,
): Promise<string> {
  const clean = username.trim().slice(0, 32);
  if (!clean) {
    throw new RoomError(400, "Username is required.");
  }
  const takenByOther = Object.entries(meta.usernames).some(
    ([t, name]) => t !== token && name === clean,
  );
  if (takenByOther) {
    throw new RoomError(409, "Username is taken in this room.");
  }
  if (meta.usernames[token] !== clean) {
    await getRedis().hset(metaKey(roomId), {
      usernames: { ...meta.usernames, [token]: clean },
    });
  }
  return clean;
}

export async function saveMessage(
  roomId: string,
  id: string,
  content: string,
  username: string,
): Promise<ChatMessage> {
  const msg: ChatMessage = {
    id: id || nanoid(),
    content,
    username,
    timestamp: Date.now(),
    readBy: [username],
  };
  const redis = getRedis();
  await redis.hset(messagesKey(roomId), { [msg.id]: msg });
  return msg;
}

export async function markRead(
  roomId: string,
  messageId: string,
  username: string,
): Promise<boolean> {
  const redis = getRedis();
  const raw = await redis.hget(messagesKey(roomId), messageId);
  let parsed: unknown = raw;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return false;
  }
  const message = asMessage(parsed);
  if (!message) return false;
  if (!message.readBy.includes(username)) {
    message.readBy.push(username);
    await redis.hset(messagesKey(roomId), { [messageId]: message });
    return true;
  }
  return false;
}
