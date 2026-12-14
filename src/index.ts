// src/index.ts
import { ping } from "./db/health";
import { json } from "./http/json";

export default {
  /** Answers one request. */
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      if (pathname === "/health") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return json({ error: "method not allowed" }, 405);
        }
        await ping(env.DB);
        return json({ ok: true });
      }
      return json({ error: "not found" }, 404);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "unknown error");
      // Always 5xx: the app keeps the text and retries, but gives up on most 4xx (spec 8.3).
      return json({ error: "server error" }, 503);
    }
  },
} satisfies ExportedHandler<Env>;
