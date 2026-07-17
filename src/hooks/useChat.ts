import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ChatMessage, ClientMessage, ServerMessage } from "../lib/types";

const MAX_RECONNECT_ATTEMPTS = 3;

function playNotification() {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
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

export function useChat(roomId: string, username: string, token: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isDestroyed, setIsDestroyed] = useState(false);
  const [connectionVersion, setConnectionVersion] = useState(0);

  const ws = useRef<WebSocket | null>(null);
  const reconnectTimeout = useRef<NodeJS.Timeout | null>(null);
  const reconnectAttempts = useRef(0);
  const timerInterval = useRef<NodeJS.Timeout | null>(null);
  const lastTypingTime = useRef<number>(0);
  const typingTimeout = useRef<NodeJS.Timeout | null>(null);
  const flashInterval = useRef<NodeJS.Timeout | null>(null);
  const isVisible = useRef(true);
  const isDestroyedRef = useRef(false);

  const sendClientMessage = useCallback((msg: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify(msg));
    }
  }, []);

  const sendReadReceipts = useEffectEvent(() => {
    const unreadFromOthers = messages.filter(
      (m) => m.username !== username && m.username !== "system" && !m.readBy.includes(username)
    );

    unreadFromOthers.forEach((m) => {
      sendClientMessage({ type: "read", messageId: m.id, username });
    });
  });

  const handleSocketMessage = useEffectEvent((msg: ServerMessage) => {
    switch (msg.type) {
      case "init":
        setMessages(msg.messages);
        setOnlineUsers(msg.onlineUsers);
        setTimeRemaining(msg.ttl);

        if (timerInterval.current) clearInterval(timerInterval.current);
        timerInterval.current = setInterval(() => {
          setTimeRemaining((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
        }, 1000);

        if (isVisible.current) sendReadReceipts();
        break;

      case "message":
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.message.id)) return prev;
          return [...prev, msg.message];
        });
        if (msg.message.username !== username) {
          if (isVisible.current) {
            sendClientMessage({ type: "read", messageId: msg.message.id, username });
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
        break;

      case "typing":
        if (msg.username !== username) {
          setTypingUsers((prev) =>
            prev.includes(msg.username) ? prev : [...prev, msg.username]
          );
        }
        break;

      case "stop-typing":
        setTypingUsers((prev) => prev.filter((u) => u !== msg.username));
        break;

      case "read":
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.messageId && !m.readBy.includes(msg.username)
              ? { ...m, readBy: [...m.readBy, msg.username] }
              : m
          )
        );
        break;

      case "system":
        setMessages((prev) => {
          if (prev.some((m) => m.username === "system" && m.content === msg.content && m.timestamp === msg.timestamp)) return prev;
          return [
            ...prev,
            { id: `sys-${msg.timestamp}-${Math.random().toString(36).slice(2, 7)}`, content: msg.content, username: "system", timestamp: msg.timestamp, readBy: [] }
          ];
        });
        break;

      case "user-joined":
        setOnlineUsers((prev) =>
          prev.includes(msg.username) ? prev : [...prev, msg.username]
        );
        break;

      case "user-left":
        setOnlineUsers((prev) => prev.filter((u) => u !== msg.username));
        setTypingUsers((prev) => prev.filter((u) => u !== msg.username));
        break;

      case "destroyed":
        isDestroyedRef.current = true;
        setIsDestroyed(true);
        break;

      case "error":
        console.error("Server Error:", msg.message);
        break;
    }
  });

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
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  useEffect(() => {
    isDestroyedRef.current = false;
    let wsUrl = process.env.NEXT_PUBLIC_WS_URL;
    if (!wsUrl && typeof window !== "undefined") {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${protocol}//${window.location.host}`;
    }
    const socket = new WebSocket(`${wsUrl}/ws/${roomId}?token=${token}&username=${username}`);
    ws.current = socket;

    socket.onopen = () => {
      setIsConnected(true);
      reconnectAttempts.current = 0;
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as ServerMessage;
        handleSocketMessage(msg);
      } catch (e) {
        console.error("Failed to parse WS message", e);
      }
    };

    socket.onclose = () => {
      setIsConnected(false);
      if (isDestroyedRef.current || reconnectAttempts.current >= MAX_RECONNECT_ATTEMPTS) {
        return;
      }

      reconnectTimeout.current = setTimeout(() => {
        reconnectAttempts.current += 1;
        setConnectionVersion((version) => version + 1);
      }, 2000);
    };

    socket.onerror = (error) => {
      console.error("WebSocket Error:", error);
    };

    return () => {
      if (reconnectTimeout.current) clearTimeout(reconnectTimeout.current);
      if (timerInterval.current) clearInterval(timerInterval.current);
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      if (flashInterval.current) {
        clearInterval(flashInterval.current);
        document.title = "private_chat";
      }
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
      if (ws.current === socket) {
        ws.current = null;
      }
    };
  }, [connectionVersion, roomId, token, username]);

  const sendMessage = (content: string) => {
    sendClientMessage({ type: "message", content, username });
    sendClientMessage({ type: "stop-typing", username });
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
  };

  const sendTyping = () => {
    const now = Date.now();
    if (now - lastTypingTime.current > 2000) {
      sendClientMessage({ type: "typing", username });
      lastTypingTime.current = now;
    }

    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(() => {
      sendClientMessage({ type: "stop-typing", username });
    }, 3000);
  };

  const sendStopTyping = () => {
    sendClientMessage({ type: "stop-typing", username });
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
  };

  const destroyRoom = () => {
    sendClientMessage({ type: "destroy" });
  };

  return {
    messages,
    onlineUsers,
    typingUsers,
    timeRemaining,
    isConnected,
    isDestroyed,
    sendMessage,
    sendTyping,
    sendStopTyping,
    destroyRoom
  };
}
