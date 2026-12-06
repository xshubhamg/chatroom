import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { nanoid } from "nanoid";

import {
  UsernameTakenError,
  destroyRoom as apiDestroyRoom,
  getRoomState,
  postHeartbeat,
  postMessage,
  postRead,
  postTyping,
} from "../lib/api";
import type { ChatMessage } from "../lib/types";
import {
  generateUsername,
  setStoredUsername,
} from "../lib/username-store";

const HEARTBEAT_MS = 15_000;

function playNotification() {
  try {
    const AudioContext =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof window.AudioContext })
        .webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(800, ctx.currentTime);
    gainNode.gain.setValueAtTime(0.1, ctx.currentTime);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  } catch (e) {
    console.error("Audio playback failed", e);
  }
}

interface StreamEvent {
  event: string;
  data: string;
}

function parseSseChunk(buffer: string): { events: StreamEvent[]; rest: string } {
  const events: StreamEvent[] = [];
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    const eventMatch = part.match(/^event: (.+)$/m);
    const dataMatch = part.match(/^data: (.*)$/m);
    if (eventMatch && dataMatch) {
      events.push({ event: eventMatch[1].trim(), data: dataMatch[1] });
    }
  }
  return { events, rest };
}

export function useChat(roomId: string, username: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isDestroyed, setIsDestroyed] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const timerInterval = useRef<NodeJS.Timeout | null>(null);
  const heartbeatInterval = useRef<NodeJS.Timeout | null>(null);
  const lastTypingTime = useRef<number>(0);
  const typingTimeout = useRef<NodeJS.Timeout | null>(null);
  const flashInterval = useRef<NodeJS.Timeout | null>(null);
  const isVisible = useRef(true);
  const isDestroyedRef = useRef(false);
  const activeUsername = useRef(username);
  activeUsername.current = username;

  /* ── helpers (always see latest state) ────────────────── */

  const sendReadReceipts = useEffectEvent(() => {
    const me = activeUsername.current;
    const unreadFromOthers = messages.filter(
      (m) =>
        m.username !== me &&
        m.username !== "system" &&
        !m.readBy.includes(me),
    );
    for (const m of unreadFromOthers) {
      postRead(roomId, { messageId: m.id, username: me }).catch(() => {});
    }
  });

  /** POST wrapper that rerolls the username once on a 409 conflict. */
  const withUsernameRetry = useCallback(
    async (fn: (name: string) => Promise<unknown>) => {
      try {
        await fn(activeUsername.current);
      } catch (err) {
        if (err instanceof UsernameTakenError) {
          const fresh = generateUsername();
          setStoredUsername(fresh);
          activeUsername.current = fresh;
          await fn(fresh);
        } else {
          throw err;
        }
      }
    },
    [],
  );

  const applyServerMessage = useEffectEvent((msg: ChatMessage) => {
    const me = activeUsername.current;
    setMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
    if (msg.username !== me) {
      if (isVisible.current) {
        postRead(roomId, { messageId: msg.id, username: me }).catch(() => {});
      } else {
        playNotification();
        if (!flashInterval.current) {
          let showNew = true;
          flashInterval.current = setInterval(() => {
            document.title = showNew ? "💬 New Message" : "private_chat";
            showNew = !showNew;
          }, 1000);
        }
      }
    }
  });

  const handleStreamEvent = useEffectEvent((evt: StreamEvent) => {
    setIsConnected(true);
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(evt.data) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (evt.event) {
      case "init": {
        const msgs = Array.isArray(payload.messages)
          ? (payload.messages as ChatMessage[])
          : [];
        setMessages(msgs);
        setOnlineUsers(
          Array.isArray(payload.onlineUsers)
            ? (payload.onlineUsers as string[])
            : [],
        );
        setTimeRemaining(
          typeof payload.ttl === "number" ? payload.ttl : null,
        );
        if (isVisible.current) sendReadReceipts();
        break;
      }
      case "message":
        if (payload.message) {
          applyServerMessage(payload.message as ChatMessage);
        }
        break;
      case "read": {
        const messageId = payload.messageId as string;
        const reader = payload.username as string;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId && !m.readBy.includes(reader)
              ? { ...m, readBy: [...m.readBy, reader] }
              : m,
          ),
        );
        break;
      }
      case "typing-users":
        setTypingUsers(
          Array.isArray(payload.users) ? (payload.users as string[]) : [],
        );
        break;
      case "online-users":
        setOnlineUsers(
          Array.isArray(payload.users) ? (payload.users as string[]) : [],
        );
        break;
      case "ttl":
        setTimeRemaining(typeof payload.ttl === "number" ? payload.ttl : null);
        break;
      case "destroyed":
        isDestroyedRef.current = true;
        setIsDestroyed(true);
        break;
      default:
        break;
    }
  });

  /* ── tab visibility: read receipts + title reset ───────── */

  useEffect(() => {
    const handleVisibilityChange = () => {
      isVisible.current = document.visibilityState === "visible";
      if (isVisible.current) {
        if (flashInterval.current) {
          clearInterval(flashInterval.current);
          flashInterval.current = null;
          document.title = "private_chat";
        }
        sendReadReceipts();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  /* ── local TTL countdown (corrected by server `ttl` events) */

  useEffect(() => {
    if (timerInterval.current) clearInterval(timerInterval.current);
    timerInterval.current = setInterval(() => {
      setTimeRemaining((prev) =>
        prev !== null && prev > 0 ? prev - 1 : prev,
      );
    }, 1000);
    return () => {
      if (timerInterval.current) clearInterval(timerInterval.current);
    };
  }, []);

  /* ── stream + heartbeat lifecycle ──────────────────────── */

  useEffect(() => {
    isDestroyedRef.current = false;
    setIsDestroyed(false);
    setAuthError(null);
    const controller = new AbortController();
    abortRef.current = controller;

    // Initial snapshot so the UI paints even before the first SSE event.
    getRoomState(roomId)
      .then((state) => {
        if (controller.signal.aborted) return;
        setMessages(state.messages);
        setOnlineUsers(state.onlineUsers);
        setTypingUsers(state.typingUsers);
        setTimeRemaining(state.ttl);
        setIsConnected(true);
        if (isVisible.current) sendReadReceipts();
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof Error ? err.message : "Failed to load room.";
        setAuthError(message);
      });

    const beat = () => {
      withUsernameRetry((name) =>
        postHeartbeat(roomId, { username: name }),
      ).catch(() => {});
    };
    beat();
    heartbeatInterval.current = setInterval(beat, HEARTBEAT_MS);

    // SSE stream via fetch + reader (EventSource can't carry request
    // init, and fetch gives us clean abort semantics in StrictMode).
    let buffer = "";
    (async () => {
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/stream`,
          { signal: controller.signal },
        );
        if (!res.ok || !res.body) {
          throw new Error(`Stream failed (${res.status})`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { events, rest } = parseSseChunk(buffer);
          buffer = rest;
          for (const evt of events) handleStreamEvent(evt);
          if (isDestroyedRef.current) {
            reader.cancel().catch(() => {});
            break;
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("Stream error:", err);
        setIsConnected(false);
        // The server caps stream lifetime (see maxDuration); simply
        // re-establish the stream to resume realtime updates.
        if (!isDestroyedRef.current) {
          setTimeout(() => {
            if (!controller.signal.aborted && !isDestroyedRef.current) {
              getRoomState(roomId)
                .then((state) => {
                  if (controller.signal.aborted) return;
                  setMessages(state.messages);
                  setOnlineUsers(state.onlineUsers);
                  setTypingUsers(state.typingUsers);
                  setTimeRemaining(state.ttl);
                  setIsConnected(true);
                })
                .catch(() => {});
            }
          }, 2000);
        }
      }
    })();

    return () => {
      controller.abort();
      if (heartbeatInterval.current) clearInterval(heartbeatInterval.current);
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      if (flashInterval.current) {
        clearInterval(flashInterval.current);
        flashInterval.current = null;
        document.title = "private_chat";
      }
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [roomId, username, withUsernameRetry]);

  /* ── actions ───────────────────────────────────────────── */

  const sendMessage = useCallback(
    (content: string) => {
      const text = content.trim();
      if (!text) return;
      const optimistic: ChatMessage = {
        id: nanoid(),
        content: text,
        username,
        timestamp: Date.now(),
        readBy: [username],
      };
      setMessages((prev) => [...prev, optimistic]);
      withUsernameRetry((name) =>
        postMessage(roomId, { id: optimistic.id, content: text, username: name }),
      ).catch(() => {
        // Roll back the optimistic copy on failure.
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      });
      withUsernameRetry((name) =>
        postTyping(roomId, { username: name, typing: false }),
      ).catch(() => {});
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
    },
    [roomId, username, withUsernameRetry],
  );

  const sendTyping = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingTime.current > 2000) {
      withUsernameRetry((name) =>
        postTyping(roomId, { username: name, typing: true }),
      ).catch(() => {});
      lastTypingTime.current = now;
    }
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(() => {
      withUsernameRetry((name) =>
        postTyping(roomId, { username: name, typing: false }),
      ).catch(() => {});
    }, 3000);
  }, [roomId, withUsernameRetry]);

  const sendStopTyping = useCallback(() => {
    withUsernameRetry((name) =>
      postTyping(roomId, { username: name, typing: false }),
    ).catch(() => {});
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
  }, [roomId, withUsernameRetry]);

  const destroyRoom = useCallback(() => {
    apiDestroyRoom(roomId).catch(() => {});
  }, [roomId]);

  return {
    messages,
    onlineUsers,
    typingUsers,
    timeRemaining,
    isConnected,
    isDestroyed,
    authError,
    sendMessage,
    sendTyping,
    sendStopTyping,
    destroyRoom,
  };
}
