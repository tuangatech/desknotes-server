// src/index.ts
import { app } from "./app";

export default {
  /** Answers one request. */
  fetch: (request: Request, env: Env, ctx?: ExecutionContext) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
