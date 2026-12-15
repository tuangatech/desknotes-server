// src/http/env.ts
// What Hono knows about a request.

import type { AccountId } from "../auth/account-id";
import type { SignedIn } from "./session";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Set once the credential has been checked. */
    account: AccountId;
    /** Set when that credential was the session cookie. */
    session: SignedIn;
    /** Set by the note page: the one style element the editor adds carries it. */
    styleNonce: string;
  };
};
