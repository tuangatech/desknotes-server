// src/index.ts
import { app } from "./app";
import { noteCipher } from "./db/crypto";
import { logError } from "./http/errors";
import { runDaily } from "./jobs/daily";

export default {
  /** Answers one request. */
  fetch: (request: Request, env: Env, ctx?: ExecutionContext) => app.fetch(request, env, ctx),

  /** The Cron Trigger: the daily job. A failure is logged, and left to show as a failed run. */
  scheduled: (_controller: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(
      runDaily(env.DB, { cipher: noteCipher(env) }).catch((error: unknown) => {
        logError(error);
        throw error;
      }),
    );
  },
} satisfies ExportedHandler<Env>;
