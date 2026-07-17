import { nanoid } from "nanoid";
import { NextRequest, NextResponse } from "next/server";
import { ROOM_TTL_SECONDS } from "./lib/constants";
import { redis } from "./lib/redis";

export const proxy = async (req: NextRequest) => {
  const pathname = req.nextUrl.pathname;

  const roomMatch = pathname.match(/^\/room\/([^/]+)$/);
  if (!roomMatch) return NextResponse.redirect(new URL("/", req.url));

  const roomId = roomMatch[1];
  const meta = await redis.hgetall<{ connected: string[]; createdAt: number }>(
    `meta:${roomId}`,
  );

  if (!meta)
    return NextResponse.redirect(new URL("/?error=room-not-found", req.url));

  const connected = Array.isArray(meta.connected) ? meta.connected : [];

  const existingToken = req.cookies.get("x-auth-token")?.value;

  if (existingToken && connected.includes(existingToken)) {
    return NextResponse.next();
  }

  if (connected.length >= 2) {
    return NextResponse.redirect(new URL("/?error=room-full", req.url));
  }

  const response = NextResponse.next();
  const token = nanoid();

  response.cookies.set("x-auth-token", token, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
  });

  await redis.hset(`meta:${roomId}`, { connected: [...connected, token] });

  return response;
};

export const config = {
  matcher: "/room/:path*",
};
