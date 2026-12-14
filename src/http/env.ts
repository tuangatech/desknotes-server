// src/http/env.ts
// What Hono knows about a request.

import type { AccountId } from "../auth/account-id";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Set once the credential has been checked. */
    account: AccountId;
  };
};
