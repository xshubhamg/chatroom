import Elysia from "elysia";

import { requireAuth, RoomError } from "@/lib/room";

export const authMiddleware = new Elysia({ name: "auth" })
  .error({ RoomError })
  .onError(({ code, error, set }) => {
    if (code === "RoomError") {
      const err = error as RoomError;
      set.status = err.status;
      return { error: err.message };
    }
  })
  .derive({ as: "scoped" }, async ({ params, cookie }) => {
    const roomId = (params as Record<string, string | undefined>)?.roomId;
    const token = cookie["x-auth-token"]?.value as string | undefined;
    const auth = await requireAuth(roomId ?? "", token);
    return { auth };
  });
