import type { ChatMessage } from "./types";

/* ── errors ─────────────────────────────────────────────── */

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class UsernameTakenError extends ApiError {
  constructor() {
    super(409, "Username is taken in this room.");
    this.name = "UsernameTakenError";
  }
}

/* ── core ───────────────────────────────────────────────── */

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = (await res.json().catch(() => ({}))) as
    | Record<string, unknown>
    | unknown[];

  if (!res.ok) {
    if (res.status === 409) throw new UsernameTakenError();
    const message =
      typeof data === "object" && data !== null && "error" in data
        ? String((data as Record<string, unknown>).error)
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return data as T;
}

/* ── rooms ──────────────────────────────────────────────── */

export function createRoom(): Promise<{ roomId: string }> {
  return request("/api/rooms/create", { method: "POST" });
}

export interface RoomState {
  messages: ChatMessage[];
  onlineUsers: string[];
  typingUsers: string[];
  ttl: number;
}

export function getRoomState(roomId: string): Promise<RoomState> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/state`);
}

export function postMessage(
  roomId: string,
  body: { id: string; content: string; username: string },
): Promise<{ message: ChatMessage }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postTyping(
  roomId: string,
  body: { username: string; typing: boolean },
): Promise<{ ok: boolean }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/typing`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postRead(
  roomId: string,
  body: { messageId: string; username: string },
): Promise<{ ok: boolean; updated: boolean }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/read`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postHeartbeat(
  roomId: string,
  body: { username: string },
): Promise<{ ok: boolean }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/heartbeat`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function destroyRoom(roomId: string): Promise<{ ok: boolean }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/destroy`, {
    method: "DELETE",
  });
}
