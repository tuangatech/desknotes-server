// src/http/json.ts

/** Builds a JSON reply that no cache may keep. */
export function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** The reply to a method a known path does not have. */
export function methodNotAllowed(allow: string): () => Response {
  return () => {
    const reply = json({ error: "method not allowed" }, 405);
    reply.headers.set("Allow", allow);
    return reply;
  };
}
