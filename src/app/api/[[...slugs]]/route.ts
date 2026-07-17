import { Elysia } from "elysia";
import { nanoid } from "nanoid";
import { redis } from "@/lib/redis";
import { ROOM_TTL_SECONDS } from "@/lib/constants";
import { authMiddleware } from "./auth";
import z from "zod";

export const rooms = new Elysia({ prefix: "/rooms" })
  .post("/create", async () => {
    const roomId = nanoid();

    await redis.hset(`meta:${roomId}`, {
      connected: [],
      createdAt: Date.now(),
    });

    await redis.expire(`meta:${roomId}`, ROOM_TTL_SECONDS);
    return { roomId };
  })
  .get("/token", ({ cookie }) => {
    const token = (cookie as Record<string, { value: string | undefined }>)[
      "x-auth-token"
    ]?.value;
    if (!token) {
      return { error: "Not authenticated" };
    }
    return { token };
  });

export const messages = new Elysia({ prefix: "/messages" })
  .use(authMiddleware)
  .post("/", async ({ body, auth }) => {});

export const app = new Elysia({ prefix: "/api" }).use(rooms).use(messages);

export const GET = app.fetch;
export const POST = app.fetch;
