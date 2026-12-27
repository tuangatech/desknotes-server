// The admin pages (spec 10): who may see them, what each action does, and that none shows a note.

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { nowSeconds } from "../src/auth/session";
import { checks } from "../src/admin/dashboard";
import { requestsPerDay } from "../src/notes/estimate";
import { accountRow, browse, invite, newAccount, resetSettings, setState, signInAs } from "./helpers";

afterEach(async () => {
  await resetSettings();
  await env.DB.prepare("DELETE FROM admin_log").run();
});

type User = Awaited<ReturnType<typeof newAccount>>;
let made: User | undefined;

/** An account that has signed in before, so that lifting a block leaves it active. */
async function signedUp(): Promise<User> {
  const user = await newAccount();
  await env.DB.prepare("UPDATE accounts SET key_hash = ?2 WHERE id = ?1").bind(user.id, `hash-${user.id}`).run();
  return user;
}

/** The one admin: the address is in the test's ADMIN_EMAILS. */
async function admin(): Promise<User> {
  if (!made) {
    made = await newAccount();
    await env.DB.prepare("UPDATE accounts SET email = 'admin@example.com' WHERE id = ?1").bind(made.id).run();
  }
  // Storage may have been reset between tests.
  if (!(await accountRow(made.id))) {
    made = undefined;
    return admin();
  }
  return made;
}

const log = async () =>
  (await env.DB.prepare("SELECT action FROM admin_log ORDER BY id").all<{ action: string }>()).results.map(
    (line) => line.action,
  );

const act = async (who: User, id: string, action: string) =>
  who.web("POST", `/admin/accounts/${id}/${action}`);

describe("the door", () => {
  it("is not there for anyone but an admin", async () => {
    const boss = await admin();
    const user = await newAccount();
    const missing = await (await user.web("GET", "/nothing")).text();
    for (const reply of [await user.web("GET", "/admin"), await browse("", "GET", "/admin")]) {
      expect(reply.status).toBe(404);
      expect(await reply.text()).toBe(missing);
    }
    expect((await boss.web("GET", "/admin")).status).toBe(200);
  });

  it("asks for a sign-in of the last 12 hours", async () => {
    const boss = await admin();
    const old = await signInAs(boss.id, nowSeconds() - 13 * 60 * 60);
    const reply = await browse(old, "GET", "/admin");
    expect(reply.status).toBe(403);
    expect(await reply.text()).toContain("Sign in again");
    expect((await browse(old, "POST", `/admin/accounts/${boss.id}/revoke`)).status).toBe(403);
    expect(await log()).toEqual([]);
  });

  it("refuses a form from another site", async () => {
    const boss = await admin();
    const user = await newAccount();
    const reply = await boss.web("POST", `/admin/accounts/${user.id}/suspend`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(reply.status).toBe(403);
    expect((await accountRow(user.id))!["status"]).toBe("active");
  });
});

describe("accounts", () => {
  it("never shows the text or title of a note", async () => {
    const boss = await admin();
    const user = await newAccount();
    await user.save("main", "Very private title\nand text");
    for (const path of ["/admin", "/admin/accounts", `/admin/accounts/${user.id}`, "/admin/log"]) {
      const page = await (await boss.web("GET", path)).text();
      expect(page).not.toContain("private title");
    }
  });

  it("finds by email, state and storage", async () => {
    const boss = await admin();
    const user = await newAccount();
    const list = async (query: string) => (await boss.web("GET", `/admin/accounts?${query}`)).text();
    expect(await list(`q=${user.email.slice(0, 13).toUpperCase()}`)).toContain(user.email);
    expect(await list("q=nobody-here")).not.toContain(user.email);
    expect(await list("state=suspended&sort=storage")).not.toContain(user.email);
  });

  it("invites with a link shown once, and renews it", async () => {
    const boss = await admin();
    const send = async () => {
      const reply = await boss.web("POST", "/admin/accounts/invite", { form: { email: "New.One@Example.com" } });
      return /\/invite#([A-Za-z0-9_-]{43})/.exec(await reply.text())![1]!;
    };
    const first = await send();
    const second = await send();
    expect(second).not.toBe(first);
    const accept = (code: string) => browse("", "POST", "/invite", { form: { code } });
    expect((await accept(first)).status).toBe(400);
    expect((await accept(second)).status).toBe(200);
    expect(await log()).toEqual(["Invited", "New link"]);
    expect((await boss.web("POST", "/admin/accounts/invite", { form: { email: "no" } })).status).toBe(422);
  });

  it("suspends and reactivates", async () => {
    const boss = await admin();
    const user = await signedUp();
    expect((await act(boss, user.id, "suspend")).status).toBe(303);
    expect((await accountRow(user.id))!["status"]).toBe("suspended");
    expect((await user.list()).status).toBe(401);
    await act(boss, user.id, "reactivate");
    expect(await accountRow(user.id)).toMatchObject({ status: "active", suspended_at: null });
    // Nothing to do, and nothing written to the log.
    await act(boss, user.id, "reactivate");
    expect(await log()).toEqual(["Suspended", "Reactivated"]);
  });

  it("revokes every token", async () => {
    const boss = await admin();
    const user = await newAccount();
    await act(boss, user.id, "revoke");
    expect((await user.list()).status).toBe(401);
  });

  it("deletes so that only an admin can undo it", async () => {
    const boss = await admin();
    const invited = await invite();
    await act(boss, invited.accountId!, "delete");
    expect((await browse("", "POST", "/invite", { form: { code: invited.code } })).status).toBe(400);
    await act(boss, invited.accountId!, "reactivate");
    expect((await accountRow(invited.accountId!))!["status"]).toBe("invited");

    const user = await signedUp();
    await act(boss, user.id, "delete");
    expect(await accountRow(user.id)).toMatchObject({ status: "deleting", deleted_by: "admin" });
    // Nobody can cancel it, so it waits for nothing but the next daily run.
    const due = await env.DB.prepare("SELECT delete_after <= datetime('now') AS due FROM accounts WHERE id = ?1")
      .bind(user.id)
      .first<number>("due");
    expect(due).toBe(1);
    expect((await user.web("POST", "/account/delete/cancel")).status).toBe(403);
    await act(boss, user.id, "reactivate");
    expect(await accountRow(user.id)).toMatchObject({ status: "active", deleted_by: null, delete_after: null });
  });

  it("leaves a user's own delete to the user", async () => {
    const boss = await admin();
    const user = await newAccount();
    await setState(user.id, "deleting", { deletedBy: "user" });
    await act(boss, user.id, "reactivate");
    expect(await accountRow(user.id)).toMatchObject({ status: "deleting", deleted_by: "user" });
  });

  it("does not let an admin shut themselves out", async () => {
    const boss = await admin();
    for (const action of ["suspend", "delete"]) expect((await act(boss, boss.id, action)).status).toBe(403);
    expect((await accountRow(boss.id))!["status"]).toBe("active");
  });
});

describe("settings", () => {
  const rows = async () => (await env.DB.prepare("SELECT name, value FROM settings").all()).results;

  it("stores what differs from the default, and logs each change", async () => {
    const boss = await admin();
    const save = (form: Record<string, string>) => boss.web("POST", "/admin/settings", { form });
    expect((await save({ max_notes: "9", banner: "Hello" })).status).toBe(303);
    expect(await rows()).toEqual(
      expect.arrayContaining([
        { name: "max_notes", value: "9" },
        { name: "banner", value: "Hello" },
      ]),
    );
    expect((await save({ max_notes: "7", banner: "" })).status).toBe(303);
    expect(await rows()).toEqual([]);
    expect(await log()).toContain("Changed max_notes from 7 to 9");
    expect(await log()).toContain("Changed banner from Hello to none");
  });

  it("saves nothing when a value is not allowed", async () => {
    const boss = await admin();
    const reply = await boss.web("POST", "/admin/settings", { form: { max_notes: "9", poll_busy_seconds: "1" } });
    expect(reply.status).toBe(422);
    expect(await reply.text()).toContain("poll_busy_seconds");
    expect(await rows()).toEqual([]);
  });

  it("estimates the requests of a day", () => {
    expect(requestsPerDay({ accounts: 50, computers: 100 }, 30, 300)).toBe(42_900);
    expect(requestsPerDay({ accounts: 0, computers: 0 }, 30, 300)).toBe(0);
  });
});

describe("the health lines", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const states = (databaseBytes: number, lastDailyJob: string | null) =>
    checks({ databaseBytes, lastDailyJob }, now).map((check) => check.state);

  it("warn of a full database and a job that has stopped", () => {
    expect(states(1, "2026-12-14 04:00:00")).toEqual(["fine", "fine"]);
    expect(states(400 * 1024 * 1024, null)).toEqual(["warning", "warning"]);
    expect(states(480 * 1024 * 1024, "2026-12-11 04:00:00")).toEqual(["problem", "warning"]);
    expect(states(1, "2026-12-01 04:00:00")).toEqual(["fine", "problem"]);
  });

  const older = (olderRows: number | null) => checks({ databaseBytes: 1, lastDailyJob: "2026-12-14 04:00:00", olderRows }, now).slice(2);

  it("have no line about keys while only key 1 exists", () => {
    expect(older(null)).toEqual([]);
    expect(checks({ databaseBytes: 1, lastDailyJob: "2026-12-14 04:00:00" }, now)).toHaveLength(2);
  });

  it("warn while rows are under an older key, and say how long it takes at least", () => {
    const [line] = older(41);
    expect(line).toMatchObject({ name: "Rows under an older note key", state: "warning", value: "41" });
    expect(line!.action).toContain("at least 3 days");
    expect(older(0)[0]).toMatchObject({ state: "fine" });
  });
});

describe("the dashboard and the key move", () => {
  const KEY_2 = crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });

  it("shows the rows still under an older key only when a newer key is set", async () => {
    const boss = await admin();
    const user = await newAccount();
    await user.save("a", "Plum jam");
    const before = await (await boss.web("GET", "/admin")).text();
    expect(before).not.toContain("Rows under an older note key");

    const after = await (await boss.web("GET", "/admin", { env: { NOTE_KEY_2: KEY_2 } as Partial<Env> })).text();
    expect(after).toContain("Rows under an older note key");
    expect(after).not.toContain("Plum jam");
  });
});
