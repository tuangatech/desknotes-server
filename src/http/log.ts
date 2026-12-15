// src/http/log.ts
// The Worker's own line for each request (design 8.3). Never a token, IP address, location or note
// text: the route's pattern, not the address asked for. With the account id on every line, a location
// would make the log a history of where each person was (design 4.4).

import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import type { AppEnv } from "./env";

export const logRequest = createMiddleware<AppEnv>(async (c, next) => {
  const start = Date.now();
  await next();
  console.log(
    JSON.stringify({
      method: c.req.method,
      route: routePath(c, -1),
      status: c.res.status,
      ms: Date.now() - start,
      account: c.get("account") ?? null,
    }),
  );
});
