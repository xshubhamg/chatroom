"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { api } from "@/lib/eden";
import { ANIMALS } from "@/lib/constants";
import {
  ensureStoredUsername,
  setStoredUsername,
  useStoredUsername,
} from "@/lib/username-store";
import { RefreshCw } from "lucide-react";

/* ── helpers ──────────────────────────────────────────── */

function generateUsername(): string {
  const animal = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  const id = nanoid(5);
  return `anonymous-${animal}-${id}`;
}

function extractRoomId(input: string): string {
  const trimmed = input.trim();
  // handle full URLs like http://localhost:3000/room/abc123
  const match = trimmed.match(/\/room\/([^/?#]+)/);
  if (match) return match[1];
  return trimmed;
}

function rerollUsername() {
  setStoredUsername(generateUsername());
}

/* ── banner config ────────────────────────────────────── */

const BANNER_MESSAGES: Record<string, { text: string; type: "error" | "status" }> = {
  "room-not-found": {
    text: "Room not found. It may have expired or been destroyed.",
    type: "error",
  },
  "room-full": {
    text: "Room is full. Maximum 2 participants allowed.",
    type: "error",
  },
  "room-expired": {
    text: "Room expired. The self-destruct timer ran out.",
    type: "status",
  },
  "room-destroyed": {
    text: "Room was destroyed by a participant.",
    type: "status",
  },
};

/* ── inner page (needs useSearchParams) ───────────────── */

function HomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const [roomInput, setRoomInput] = useState("");
  const [dismissedBannerKey, setDismissedBannerKey] = useState<string | null>(null);
  const username = useStoredUsername();
  const bannerKey = searchParams.get("error") || searchParams.get("status");
  const banner =
    bannerKey &&
    bannerKey !== dismissedBannerKey &&
    Object.hasOwn(BANNER_MESSAGES, bannerKey)
      ? BANNER_MESSAGES[bannerKey]
      : null;

  /* ── username init ──────────────────────────────────── */

  useEffect(() => {
    ensureStoredUsername(generateUsername);
  }, []);

  /* ── banner from URL params ─────────────────────────── */

  useEffect(() => {
    if (!bannerKey || bannerKey === dismissedBannerKey || !Object.hasOwn(BANNER_MESSAGES, bannerKey)) {
      return;
    }

    const timeout = setTimeout(() => {
      setDismissedBannerKey((currentKey) =>
        currentKey === bannerKey ? currentKey : bannerKey
      );
    }, 5000);

    return () => clearTimeout(timeout);
  }, [bannerKey, dismissedBannerKey]);

  /* ── mutations ──────────────────────────────────────── */

  const createRoom = useMutation({
    mutationFn: async () => {
      const res = await api.rooms.create.post();
      return res;
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["rooms"] });

      if (res.data && res.status === 200) {
        router.push(`/room/${res.data.roomId}`);
      }
    },
  });

  const handleJoin = () => {
    const id = extractRoomId(roomInput);
    if (id) router.push(`/room/${id}`);
  };

  /* ── render ─────────────────────────────────────────── */

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-0">
        {/* Banner */}
        {banner && (
          <div
            className={`animate-slide-down mb-4 rounded border px-4 py-3 font-mono text-sm ${
              banner.type === "error"
                ? "border-red-800/60 bg-red-950/40 text-red-400"
                : "border-amber-800/60 bg-amber-950/40 text-amber-400"
            }`}
          >
            <span className="opacity-60">{">"} </span>
            {banner.text}
          </div>
        )}

        {/* Card */}
        <div className="scanlines rounded-lg border border-zinc-800 bg-zinc-900/50 backdrop-blur-sm">
          {/* Header */}
          <div className="px-6 pt-6 pb-4">
            <h1 className="text-2xl font-bold text-green-400 terminal-glow">
              {">"}_private_chat
              <span className="animate-blink text-green-400/80">▌</span>
            </h1>
            <p className="mt-1.5 text-xs tracking-wide text-zinc-500">
              ephemeral • encrypted-feel • self-destructive
            </p>
            <p className="mt-3 text-xs leading-relaxed text-zinc-400">
              Private, self-destructing 2-person chat rooms. 10-minute TTL.
              No accounts needed. No history saved.
            </p>
          </div>

          <div className="border-t border-zinc-800" />

          {/* Identity */}
          <div className="px-6 py-4">
            <p className="mb-2 block text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
              Your Identity
            </p>
            <div className="flex items-center gap-2">
              <div className="flex-1 truncate rounded border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-sm text-zinc-300">
                {username || "…"}
              </div>
              <button
                type="button"
                onClick={rerollUsername}
                className="cursor-pointer rounded border border-zinc-800 bg-zinc-800 px-3 py-2 text-sm text-zinc-400 transition-colors hover:bg-zinc-700 hover:text-zinc-200"
                title="Regenerate username"
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </div>

          <div className="border-t border-zinc-800" />

          {/* Create Room */}
          <div className="px-6 py-4">
            <p className="mb-2 block text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
              Create New Room
            </p>
            <button
              type="button"
              onClick={() => createRoom.mutate()}
              disabled={createRoom.isPending}
              className="w-full cursor-pointer rounded bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {createRoom.isPending ? "CREATING..." : "CREATE SECURE ROOM"}
            </button>
            {createRoom.isError && (
              <p className="mt-2 text-xs text-red-400">
                {">"} Failed to create room. Try again.
              </p>
            )}
          </div>

          <div className="border-t border-zinc-800" />

          {/* Join Room */}
          <div className="px-6 py-4">
            <label
              htmlFor="join-room-input"
              className="mb-2 block text-[10px] font-semibold uppercase tracking-widest text-zinc-500"
            >
              Join Existing Room
            </label>
            <div className="flex gap-2">
              <input
                id="join-room-input"
                type="text"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleJoin();
                }}
                placeholder="Room ID or URL…"
                className="flex-1 rounded border border-zinc-800 bg-zinc-950/80 px-3 py-2 font-mono text-sm text-zinc-300 placeholder:text-zinc-600 outline-none transition-colors focus:border-zinc-600"
              />
              <button
                type="button"
                onClick={handleJoin}
                disabled={!roomInput.trim()}
                className="cursor-pointer rounded bg-zinc-800 px-4 py-2 text-sm font-semibold text-zinc-400 transition-colors hover:bg-zinc-700 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                JOIN
              </button>
            </div>
          </div>

          {/* Footer */}
          <div className="border-t border-zinc-800 px-6 py-3">
            <p className="text-center text-[10px] tracking-wide text-zinc-600">
              rooms self-destruct after 10 minutes of inactivity
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── page export (Suspense boundary for useSearchParams) ── */

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <p className="animate-blink text-zinc-500">loading…</p>
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  );
}
