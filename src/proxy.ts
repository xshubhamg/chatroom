import { nanoid } from "nanoid";
import { NextRequest, NextResponse } from "next/server";
import { ROOM_TTL_SECONDS } from "./lib/constants";
import { getMeta, metaKey, touchRoom } from "./lib/room";
import { getRedis } from "./lib/redis";

export const proxy = async (req: NextRequest) => {
  const pathname = req.nextUrl.pathname;

  const roomMatch = pathname.match(/^\/room\/([^/]+)$/);
  if (!roomMatch) return NextResponse.redirect(new URL("/", req.url));

  const roomId = roomMatch[1];

  let meta;
  try {
    meta = await getMeta(roomId);
  } catch {
    // Redis unavailable — let the page render and surface the error
    // through the API instead of breaking the redirect chain.
    return NextResponse.next();
  }

  if (!meta)
    return NextResponse.redirect(new URL("/?error=room-not-found", req.url));

  const connected = meta.connected;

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
    maxAge: ROOM_TTL_SECONDS,
  });

  const redis = getRedis();
  await redis.hset(metaKey(roomId), { connected: [...connected, token] });
  // A fresh participant counts as activity — restart the inactivity timer.
  await touchRoom(roomId);

  return response;
};

export const config = {
  matcher: "/room/:path*",
};
