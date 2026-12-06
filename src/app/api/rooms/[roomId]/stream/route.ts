import { NextRequest } from "next/server";

import {
  getMessages,
  getMeta,
  getOnlineUsers,
  getTtl,
  getTypingUsers,
  requireAuth,
  RoomError,
} from "@/lib/room";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Long-lived stream: Vercel cuts it here, the client transparently
// reconnects and re-syncs from Redis (full history is persisted).
export const maxDuration = 60;

const POLL_MS = 1000;

function encode(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
  );
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  const token = req.cookies.get("x-auth-token")?.value;

  try {
    await requireAuth(roomId, token);
  } catch (err) {
    const status = err instanceof RoomError ? err.status : 401;
    const message = err instanceof Error ? err.message : "Unauthorized";
    return Response.json({ error: message }, { status });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let polling = false;
      let interval: ReturnType<typeof setInterval> | null = null;
      const close = () => {
        if (!closed) {
          closed = true;
          if (interval) clearInterval(interval);
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      };
      req.signal.addEventListener("abort", close);

      const seenMessages = new Map<string, string>();
      let initialized = false;
      let lastTyping = "";
      let lastOnline = "";

      const poll = async () => {
        // Redis can take longer than the poll interval; never overlap polls.
        if (closed || polling) return;
        polling = true;
        try {
          const meta = await getMeta(roomId);
          if (!meta) {
            controller.enqueue(encode("destroyed", {}));
            close();
            return;
          }

          const [messages, typingUsers, onlineUsers, ttl] = await Promise.all([
            getMessages(roomId),
            getTypingUsers(roomId),
            getOnlineUsers(roomId),
            getTtl(roomId),
          ]);

          if (!initialized) {
            initialized = true;
            for (const m of messages) {
              seenMessages.set(m.id, m.readBy.slice().sort().join(","));
            }
            controller.enqueue(
              encode("init", { messages, onlineUsers, ttl }),
            );
          }

          for (const m of messages) {
            const sig = m.readBy.slice().sort().join(",");
            const prev = seenMessages.get(m.id);
            if (prev === undefined) {
              controller.enqueue(encode("message", { message: m }));
              seenMessages.set(m.id, sig);
            } else if (prev !== sig) {
              // readBy changed — fan out one `read` per new reader.
              const prevReaders = new Set(prev ? prev.split(",") : []);
              for (const reader of m.readBy) {
                if (!prevReaders.has(reader)) {
                  controller.enqueue(
                    encode("read", {
                      messageId: m.id,
                      username: reader,
                    }),
                  );
                }
              }
              seenMessages.set(m.id, sig);
            }
          }

          const typingSig = typingUsers.join(",");
          if (typingSig !== lastTyping) {
            lastTyping = typingSig;
            controller.enqueue(encode("typing-users", { users: typingUsers }));
          }

          const onlineSig = onlineUsers.join(",");
          if (onlineSig !== lastOnline) {
            lastOnline = onlineSig;
            controller.enqueue(encode("online-users", { users: onlineUsers }));
          }

          controller.enqueue(encode("ttl", { ttl }));
        } catch (err) {
          console.error("SSE poll error:", err);
        } finally {
          polling = false;
        }
      };

      await poll();
      if (!closed) interval = setInterval(poll, POLL_MS);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
