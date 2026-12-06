import { beforeEach, describe, expect, mock, test } from "bun:test";

/**
 * The room layer talks to Upstash through `getRedis()`. Tests replace that
 * module with an in-memory hash store so the TTL and auth rules can run without
 * a network or a second process.
 */
const hashes = new Map<string, Record<string, unknown>>();

const fakeRedis = {
  hgetall(key: string) {
    return hashes.get(key) ?? null;
  },
  hget(key: string, field: string) {
    return hashes.get(key)?.[field] ?? null;
  },
  hset(key: string, value: Record<string, unknown>) {
    hashes.set(key, { ...(hashes.get(key) ?? {}), ...value });
    return 1;
  },
  hdel(key: string, field: string) {
    const hash = hashes.get(key);
    if (!hash) return 0;
    delete hash[field];
    return 1;
  },
  expire() {
    return 1;
  },
  ttl() {
    return 600;
  },
  del(...keys: string[]) {
    keys.forEach((key) => hashes.delete(key));
    return keys.length;
  },
};

mock.module("./redis", () => ({ getRedis: () => fakeRedis }));

const {
  RoomError,
  getMeta,
  getMessages,
  getOnlineUsers,
  getTypingUsers,
  markRead,
  messagesKey,
  metaKey,
  presenceKey,
  registerUsername,
  requireAuth,
  saveMessage,
  typingKey,
} = await import("./room");

const roomId = "room-1";
const token = "token-a";
const otherToken = "token-b";

function seedMeta(connected = [token]) {
  hashes.set(metaKey(roomId), {
    connected,
    usernames: {},
    createdAt: Date.now(),
  });
}

beforeEach(() => {
  hashes.clear();
});

describe("getMeta", () => {
  test("treats an empty hash as an expired room", async () => {
    hashes.set(metaKey(roomId), {});
    expect(await getMeta(roomId)).toBeNull();
  });

  test("normalizes JSON-encoded fields", async () => {
    hashes.set(metaKey(roomId), {
      connected: JSON.stringify([token]),
      usernames: JSON.stringify({ [token]: "wolf" }),
      createdAt: 42,
    });

    expect(await getMeta(roomId)).toEqual({
      connected: [token],
      usernames: { [token]: "wolf" },
      createdAt: 42,
    });
  });
});

describe("requireAuth", () => {
  test("rejects a missing token", async () => {
    seedMeta();
    await expect(requireAuth(roomId, undefined)).rejects.toMatchObject({
      status: 401,
    });
  });

  test("rejects a token that is not in the room", async () => {
    seedMeta();
    await expect(requireAuth(roomId, otherToken)).rejects.toBeInstanceOf(
      RoomError,
    );
  });

  test("accepts a connected token", async () => {
    seedMeta();
    const auth = await requireAuth(roomId, token);
    expect(auth.roomId).toBe(roomId);
    expect(auth.token).toBe(token);
  });
});

describe("getMessages", () => {
  test("sorts by timestamp and drops malformed entries", async () => {
    hashes.set(messagesKey(roomId), {
      b: { id: "b", content: "second", username: "wolf", timestamp: 2, readBy: [] },
      nope: { id: "nope" },
      a: { id: "a", content: "first", username: "hawk", timestamp: 1, readBy: [] },
    });

    expect((await getMessages(roomId)).map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("getTypingUsers and getOnlineUsers", () => {
  test("drop stale entries", async () => {
    const now = Date.now();
    hashes.set(typingKey(roomId), { wolf: now, hawk: now - 10_000 });
    hashes.set(presenceKey(roomId), {
      [token]: { username: "wolf", ts: now },
      [otherToken]: { username: "hawk", ts: now - 60_000 },
      broken: "{not json",
    });

    expect(await getTypingUsers(roomId)).toEqual(["wolf"]);
    expect(await getOnlineUsers(roomId)).toEqual(["wolf"]);
  });
});

describe("registerUsername", () => {
  test("refuses a name already used by the other participant", async () => {
    const meta = {
      connected: [token, otherToken],
      usernames: { [otherToken]: "wolf" },
      createdAt: Date.now(),
    };

    await expect(
      registerUsername(roomId, token, "wolf", meta),
    ).rejects.toMatchObject({ status: 409 });
  });

  test("is idempotent for the same token", async () => {
    seedMeta();
    const meta = await getMeta(roomId);
    if (!meta) throw new Error("meta should exist");

    expect(await registerUsername(roomId, token, "hawk", meta)).toBe("hawk");
    const saved = await getMeta(roomId);
    expect(saved?.usernames[token]).toBe("hawk");
  });
});

describe("messages", () => {
  test("markRead records a reader once", async () => {
    const message = await saveMessage(roomId, "m1", "hello", "wolf");

    expect(await markRead(roomId, message.id, "hawk")).toBe(true);
    expect(await markRead(roomId, message.id, "hawk")).toBe(false);

    const [saved] = await getMessages(roomId);
    expect(saved.readBy).toEqual(["wolf", "hawk"]);
  });
});
