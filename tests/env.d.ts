// tests/env.d.ts
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}

/** A file of the project as text, by Vite. */
declare module "*?raw" {
  const text: string;
  export default text;
}
