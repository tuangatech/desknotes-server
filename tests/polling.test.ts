// tests/polling.test.ts
// X-Poll-Seconds (spec 8.2).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { newAccount, resetSettings, setSetting, type Send } from "./helpers";

afterEach(resetSettings);

const as = (client: string, active = false): Send => ({
  headers: { "X-Client": client, ...(active ? { "X-Active": "1" } : {}) },
});

type User = Awaited<ReturnType<typeof newAccount>>;

const secondsFor = async (user: User, client: string) =>
  (await user.list(as(client))).headers.get("X-Poll-Seconds");

const rows = async (user: User) =>
  (await env.DB.prepare("SELECT client, active_at FROM presence WHERE account_id = ?1 ORDER BY client")
    .bind(user.id)
    .all<{ client: string; active_at: string }>()).results;

const age = (user: User, by: string, client?: string) =>
  env.DB.prepare(
    "UPDATE presence SET active_at = datetime('now', ?2) WHERE account_id = ?1 AND client = COALESCE(?3, client)",
  )
    .bind(user.id, by, client ?? null)
    .run();

describe("the interval", () => {
  it("is long when this client is alone, also after its own activity", async () => {
    const user = await newAccount();
    expect(await secondsFor(user, "laptop")).toBe("300");
    await user.list(as("laptop", true));
    await user.put("a", "text", 0, {}, as("laptop"));
    expect(await secondsFor(user, "laptop")).toBe("300");
  });

  it("is short while another client is in use, and long again 10 minutes later", async () => {
    const user = await newAccount();
    await user.list(as("phone", true));
    expect(await secondsFor(user, "laptop")).toBe("30");
    await age(user, "-9 minutes");
    expect(await secondsFor(user, "laptop")).toBe("30");
    await age(user, "-11 minutes");
    expect(await secondsFor(user, "laptop")).toBe("300");
  });

  it("is on a 304 and on the read of a note too", async () => {
    const user = await newAccount();
    const tag = (await user.list(as("laptop"))).headers.get("ETag")!;
    await user.read("main", as("phone", true));
    const reply = await user.list({ headers: { "X-Client": "laptop", "If-None-Match": tag } });
    expect([reply.status, reply.headers.get("X-Poll-Seconds")]).toEqual([304, "30"]);
    const read = await user.read("main", { headers: { "X-Client": "laptop", "If-None-Match": '"1"' } });
    expect([read.status, read.headers.get("X-Poll-Seconds")]).toEqual([304, "30"]);
  });

  it("is short for a client without a usable id", async () => {
    const user = await newAccount();
    const unusable: Record<string, string>[] = [{}, { "X-Client": "Not An Id!" }, { "X-Client": "a".repeat(37) }];
    for (const headers of unusable) {
      expect((await user.list({ headers })).headers.get("X-Poll-Seconds")).toBe("30");
    }
  });

  it("takes both values from the settings", async () => {
    await setSetting("poll_busy_seconds", 45);
    await setSetting("poll_quiet_seconds", 900);
    const user = await newAccount();
    expect(await secondsFor(user, "laptop")).toBe("900");
    await user.list(as("phone", true));
    expect(await secondsFor(user, "laptop")).toBe("45");
  });
});

describe("who counts as in use", () => {
  it("not a client that only reads", async () => {
    const user = await newAccount();
    await user.list(as("phone"));
    await user.read("main", as("phone"));
    expect(await rows(user)).toEqual([]);
  });

  it("one that saves, paints or deletes", async () => {
    const user = await newAccount();
    await user.put("a", "text", 0, {}, as("one"));
    await user.paint("a", "red", as("two"));
    await user.remove("a", as("three"));
    expect((await rows(user)).map((row) => row.client)).toEqual(["one", "three", "two"]);
  });

  it("any client, for a write without an id", async () => {
    const user = await newAccount();
    await user.put("a", "text");
    expect(await secondsFor(user, "laptop")).toBe("30");
  });

  it("not one whose write is refused", async () => {
    const user = await newAccount();
    await user.put("a", "x".repeat(20_001), 0, {}, as("phone", true));
    await user.paint("nothing", "red", as("phone"));
    await user.remove("main", as("phone"));
    await user.put("BAD", "text", 0, {}, as("phone"));
    expect(await rows(user)).toEqual([]);
  });

  it("one whose read with X-Active finds nothing", async () => {
    const user = await newAccount();
    await user.read("nothing", as("phone", true));
    expect((await rows(user)).map((row) => row.client)).toEqual(["phone"]);
  });

  it("not one that is refused at the door", async () => {
    const user = await newAccount();
    await user.list({ ...as("phone", true), token: "dn_wrong" });
    await user.list({ ...as("phone", true), env: { LIMIT: { limit: async () => ({ success: false }) } } });
    expect(await rows(user)).toEqual([]);
  });

  it("is written only when the stored time is over 2 minutes old", async () => {
    const user = await newAccount();
    await user.list(as("phone", true));
    await age(user, "-1 minute");
    const [recent] = await rows(user);
    await user.list(as("phone", true));
    expect((await rows(user))[0]).toEqual(recent);

    await age(user, "-3 minutes");
    const [old] = await rows(user);
    await user.list(as("phone", true));
    expect((await rows(user))[0]!.active_at > old!.active_at).toBe(true);
  });

  it("at most 20 ids, a new one taking the oldest only when it is quiet", async () => {
    const user = await newAccount();
    for (let i = 10; i < 35; i++) await user.list(as(`made-up-${i}`, true));
    expect(await rows(user)).toHaveLength(20);
    await user.list(as("late", true));
    expect((await rows(user)).map((row) => row.client)).not.toContain("late");

    await age(user, "-11 minutes", "made-up-15");
    await user.list(as("late", true));
    const clients = (await rows(user)).map((row) => row.client);
    expect(clients).toHaveLength(20);
    expect(clients).toContain("late");
    expect(clients).not.toContain("made-up-15");
  });
});
