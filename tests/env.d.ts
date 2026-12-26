// tests/env.d.ts
declare namespace Cloudflare {
  interface Env {
    /** The note key of the test run (vitest.config.ts); a deployed Worker may have others. */
    NOTE_KEY_1: string;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    TEST_PING_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}

/** The same, for the global `Env` that the Worker's handlers and the tests' requests use. */
interface Env {
  NOTE_KEY_1: string;
}

/** A file of the project as text, by Vite. */
declare module "*?raw" {
  const text: string;
  export default text;
}
