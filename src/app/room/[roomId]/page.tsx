"use client";
import { useQuery } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import { Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";

import { api } from "@/lib/eden";
import { useChat } from "@/hooks/useChat";
import { ANIMALS } from "@/lib/constants";
import { ensureStoredUsername, useStoredUsername } from "@/lib/username-store";

function generateUsername(): string {
  const animal = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  return `anonymous-${animal}-${nanoid(5)}`;
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function formatTimestamp(ts: number) {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}`;
}

function RoomPageContent({ roomId, username, token }: { roomId: string; username: string; token: string }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const {
    messages,
    onlineUsers,
    typingUsers,
    timeRemaining,
    isConnected,
    isDestroyed,
    sendMessage,
    sendTyping,
    destroyRoom
  } = useChat(roomId, username, token);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, typingUsers]);

  if (isDestroyed) {
    return (
      <div className="min-h-screen bg-black/90 flex flex-col items-center justify-center p-4">
        <h1 className="text-4xl md:text-6xl font-bold text-red-500 mb-4 tracking-widest text-center">ROOM DESTROYED</h1>
        <p className="text-zinc-500 mb-8 text-center font-mono">This room has been permanently destroyed.</p>
        <button
          type="button"
          onClick={() => router.push("/")}
          className="px-6 py-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono tracking-widest transition-colors cursor-pointer"
        >
          RETURN HOME
        </button>
      </div>
    );
  }

  if (timeRemaining === 0) {
    return (
      <div className="min-h-screen bg-black/90 flex flex-col items-center justify-center p-4">
        <h1 className="text-4xl md:text-6xl font-bold text-amber-400 mb-4 tracking-widest text-center">ROOM EXPIRED</h1>
        <p className="text-zinc-500 mb-8 text-center font-mono">The self-destruct timer ran out and this room is no longer active.</p>
        <button
          type="button"
          onClick={() => router.push("/?status=room-expired")}
          className="px-6 py-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono tracking-widest transition-colors cursor-pointer"
        >
          RETURN HOME
        </button>
      </div>
    );
  }

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (input.trim()) {
      sendMessage(input.trim());
      setInput("");
    }
  };

  return (
    <div className="h-screen max-h-screen overflow-hidden flex flex-col bg-black text-zinc-300 font-mono">
      {/* Header */}
      <header className="flex-none p-4 border-b border-zinc-800 bg-zinc-950/50 backdrop-blur flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 md:gap-4 text-xs md:text-sm">
          <button
            type="button"
            className="flex items-center gap-2 group cursor-pointer bg-transparent p-0 text-left"
            onClick={() => {
              navigator.clipboard.writeText(window.location.href);
            }}
          >
            <span className="text-zinc-500">ROOM:</span>
            <span className="text-green-400 group-hover:text-green-300 transition-colors">{roomId}</span>
            <span className="text-zinc-600 group-hover:text-zinc-400 transition-colors"><Copy size={14} /></span>
          </button>
          <span className="text-zinc-800 hidden md:inline">|</span>

          {timeRemaining !== null && (
            <div className={`flex items-center gap-2 ${
              timeRemaining < 30 ? 'text-red-500 animate-pulse' :
              timeRemaining < 60 ? 'text-amber-500' : 'text-zinc-400'
            }`}>
              <span className="text-zinc-500">TTL:</span>
              {formatTime(timeRemaining)}
            </div>
          )}
          <span className="text-zinc-800 hidden md:inline">|</span>

          <div className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500'}`}></div>
            <span className={isConnected ? 'text-green-500/70' : 'text-red-500/70'}>
              {isConnected ? 'connected' : 'reconnecting...'}
            </span>
          </div>
          <span className="text-zinc-800 hidden md:inline">|</span>

          <div className="flex items-center gap-2">
            <span className="text-zinc-500">ONLINE:</span>
            <span className={onlineUsers.length === 2 ? 'text-green-400' : 'text-amber-400'}>
              {onlineUsers.length}/2
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={destroyRoom}
          className="px-4 py-2 bg-zinc-900 border border-zinc-800 text-zinc-500 hover:bg-red-950 hover:text-red-400 hover:border-red-900 transition-all font-bold uppercase text-xs cursor-pointer tracking-widest"
        >
          DESTROY NOW
        </button>
      </header>

      {/* Messages Area */}
      <main className="flex-1 overflow-y-auto p-4 md:p-8 flex flex-col gap-4 scanlines">
        {messages.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-zinc-600">
            No messages yet. Start the conversation...
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.username === "system") {
              return (
                <div key={msg.id} className="self-center flex flex-col items-center my-4">
                  <div className="text-zinc-600 italic text-xs mb-1 border-t border-b border-dashed border-zinc-800 py-1 px-4">
                    {msg.content}
                  </div>
                </div>
              );
            }

            const isSelf = msg.username === username;
            return (
              <div key={msg.id} className={`flex flex-col max-w-[80%] ${isSelf ? 'self-end items-end' : 'self-start items-start'}`}>
                <div className="text-[10px] mb-1 px-1">
                  <span className={isSelf ? 'text-green-500/70' : 'text-zinc-500'}>{msg.username}</span>
                </div>
                <div className={`p-3 text-sm whitespace-pre-wrap break-words ${
                  isSelf
                    ? 'bg-green-950/30 border border-green-900/30 text-green-100'
                    : 'bg-zinc-800/50 border border-zinc-700/50 text-zinc-200'
                }`}>
                  {msg.content}
                </div>
                <div className="flex items-center gap-2 mt-1 px-1">
                  <span className="text-[10px] text-zinc-600">{formatTimestamp(msg.timestamp)}</span>
                  {isSelf && msg.readBy.some(u => u !== username) && (
                    <span className="text-[10px] text-green-500/80">✓ seen</span>
                  )}
                </div>
              </div>
            );
          })
        )}

        {typingUsers.length > 0 && (
          <div className="text-zinc-500 text-xs flex items-center gap-1">
            <span className="text-zinc-400">{typingUsers.join(', ')}</span> is typing
            <span className="inline-flex">
              <span className="animate-[dot-pulse_1.5s_infinite] opacity-0">.</span>
              <span className="animate-[dot-pulse_1.5s_0.5s_infinite] opacity-0">.</span>
              <span className="animate-[dot-pulse_1.5s_1s_infinite] opacity-0">.</span>
            </span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </main>

      {/* Input Area */}
      <footer className="flex-none p-4 border-t border-zinc-800 bg-zinc-950">
        <form onSubmit={handleSend} className="max-w-4xl mx-auto flex gap-2">
          <div className="flex-1 flex items-center bg-black border border-zinc-800 focus-within:border-zinc-600 transition-colors px-4 group">
            <span className="text-green-500 mr-3 animate-blink font-bold">&gt;</span>
            <input
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                sendTyping();
              }}
              placeholder="Type message..."
              className="flex-1 bg-transparent border-none outline-none text-zinc-300 py-3 h-full w-full"
              autoComplete="off"
            />
          </div>
          <button
            type="submit"
            disabled={!input.trim()}
            className="px-6 py-3 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-300 font-bold tracking-widest transition-colors cursor-pointer"
          >
            SEND
          </button>
        </form>
      </footer>
    </div>
  );
}

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = use(params);
  const router = useRouter();
  const username = useStoredUsername();

  const tokenQuery = useQuery({
    queryKey: ["room-token"],
    queryFn: async () => {
      const res = await api.rooms.token.get();

      if (res.status !== 200 || !res.data?.token) {
        throw new Error(res.data?.error ?? "Missing room token");
      }

      return res.data.token;
    },
    enabled: Boolean(username),
    staleTime: Infinity,
  });

  useEffect(() => {
    ensureStoredUsername(generateUsername);
  }, []);

  if (!username) {
    return null;
  }

  if (tokenQuery.isPending) {
    return null;
  }

  if (tokenQuery.isError || !tokenQuery.data) {
    return (
      <div className="min-h-screen bg-black/90 flex flex-col items-center justify-center p-4">
        <h1 className="text-4xl md:text-6xl font-bold text-red-500 mb-4 tracking-widest text-center">CONNECTION FAILED</h1>
        <p className="text-zinc-500 mb-8 text-center font-mono">We could not verify this chat session. Return home and try again.</p>
        <button
          type="button"
          onClick={() => router.push("/")}
          className="px-6 py-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono tracking-widest transition-colors cursor-pointer"
        >
          RETURN HOME
        </button>
      </div>
    );
  }

  return <RoomPageContent key={`${roomId}:${username}:${tokenQuery.data}`} roomId={roomId} username={username} token={tokenQuery.data} />;
}
