import { Redis } from "@upstash/redis";

let client: Redis | null = null;

/**
 * Lazy Upstash client so `next build` doesn't crash when env vars are
 * absent at build time. Throws a clear error at request time instead.
 */
export function getRedis(): Redis {
  if (!client) {
    client = Redis.fromEnv();
  }
  return client;
}
