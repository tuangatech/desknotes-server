// The note pages, the public pages, the Focus settings and X-Account (spec 6, 9).

import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { accountRow, newAccount, resetSettings, send, setSetting, type Listed } from "./helpers";

afterEach(resetSettings);

/** The JSON block of a page. */
function dataOf<T = Record<string, unknown>>(page: string): T {
  const block = /<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page);
  return JSON.parse(block![1]!) as T;
}

const text = async (reply: Response | Promise<Response>) => (await reply).text();

describe("the public pages", () => {
  it.each(["/", "/download", "/guide", "/privacy", "/terms"])("%s is open, with no inline script or style", async (path) => {
    const reply = await send("GET", path);
    expect(reply.status).toBe(200);
    expect(await reply.text()).not.toMatch(/<script(?![^>]*(?:\ssrc=|\stype="application\/json"))|<style|\sstyle=|\son[a-z]+=/i);
  });

  it("show the banner and the contact address", async () => {
    await setSetting("banner", "Maintenance <b>tonight</b>");
    await setSetting("contact", "help@example.com");
    const page = await text(send("GET", "/"));
    expect(page).toContain("Maintenance &lt;b&gt;tonight");
    expect(page).toContain("mailto:help@example.com");
  });

  it("say the apps are not out until a version is set", async () => {
    expect(await text(send("GET", "/download"))).toContain("not out yet");
    await setSetting("latest_app", "1.2.3");
    expect(await text(send("GET", "/download"))).toContain("Version 1.2.3");
  });

  const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";

  it.each([
    ["Windows", WINDOWS, "", ["Windows"]],
    ["a Mac", MAC, "", ["Mac"]],
    ["an iPhone", IPHONE, "", ["Windows", "Mac"]],
    ["an unknown browser", "", "", ["Windows", "Mac"]],
    ["Windows asking for the Mac one", WINDOWS, "?os=mac", ["Mac"]],
    ["a Mac asking for the Windows one", MAC, "?os=windows", ["Windows"]],
    ["a system there is no installer for", WINDOWS, "?os=linux", ["Windows"]],
  ])("offer the installer that fits %s", async (_, agent, query, offered) => {
    await setSetting("latest_app", "1.2.3");
    const page = await text(send("GET", `/download${query}`, { headers: { "User-Agent": agent } }));
    expect([...page.matchAll(/Download for (\w+)/g)].map((match) => match[1])).toEqual(offered);
  });
});

describe("what a page says about the service", () => {
  it("says nothing of the host, the city or the law on the privacy page", async () => {
    const page = await text(send("GET", "/privacy"));
    for (const word of ["Cloudflare", "North America", "city", "the law"]) expect(page).not.toContain(word);
  });

  it("tells what is kept and who can read it, as design 8.6 and 4.4 say", async () => {
    const page = await text(send("GET", "/privacy"));
    expect(page).toContain("country and region of your latest visit");
    expect(page).toContain("No IP address");
    expect(page).toContain("whoever runs the service");
    expect(page).toContain("<b>not</b> end-to-end encrypted");
    expect(page).toContain("You can download everything");
    expect(page).toContain("4 weeks");
  });

  it("has a footer of links only", async () => {
    const page = await text(send("GET", "/guide"));
    const footer = /<footer>(.*?)<\/footer>/s.exec(page)![1]!;
    expect(footer).not.toContain("by invitation");
    expect(footer).not.toContain("<span");
    expect([...footer.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((match) => match[1]).slice(0, 4)).toEqual([
      "Guide",
      "GitHub",
      "Privacy",
      "Terms",
    ]);
  });
});

describe("My desk", () => {
  it("gives the page the notes and the text of each Focus, and of no other note", async () => {
    const user = await newAccount();
    await user.save("a", "a note's text\nsecond line");
    await user.put("f", "* [ ] first task", 0, { kind: "focus" });
    const data = dataOf<{ notes: Listed["notes"]; texts: Record<string, string> }>(await text(user.web("GET", "/notes")));
    expect(data.notes.map((note) => note.uid).sort()).toEqual(["a", "f", "main"]);
    expect(data.texts).toEqual({ f: "* [ ] first task" });
    expect(JSON.stringify(data.notes)).not.toContain("second line");
  });

  it("has the Focus and Reminders cards with nothing stored, and + Note with no menu", async () => {
    const user = await newAccount();
    const page = await text(user.web("GET", "/notes"));
    expect(page).toContain("<h1>My desk</h1>");
    expect(page).toMatch(/data-desk="focus"[\s\S]*data-desk="reminder"/);
    expect(page).toContain('id="new-note" class="button" href="/notes/new"');
    expect(page).not.toContain("<details");
    expect(await user.count()).toBe(1);
  });

  it("gives the text of each Reminder too", async () => {
    const user = await newAccount();
    await user.put("r", "[3pm] Call Sam", 0, { kind: "reminder" });
    const page = await text(user.web("GET", "/notes"));
    expect(dataOf<{ texts: Record<string, string> }>(page).texts).toEqual({ r: "[3pm] Call Sam" });
  });

  it("shows Get started until a computer has connected", async () => {
    const user = await newAccount();
    expect(await text(user.web("GET", "/notes"))).toContain("Get started");
    await user.list();
    expect(await text(user.web("GET", "/notes"))).not.toContain("Get started");
  });

  it("needs a session", async () => {
    const user = await newAccount();
    for (const path of ["/notes", "/notes/new", "/notes/main"]) {
      expect((await send("GET", path, { token: user.token })).status).not.toBe(200);
    }
  });
});

describe("one note", () => {
  it("carries its text as data that cannot end the block", async () => {
    const user = await newAccount();
    const content = 'Title </script><script>alert(1)</script> & "quotes"';
    await user.save("a", content);
    const page = await text(user.web("GET", "/notes/a"));
    expect(page).not.toContain("<script>alert");
    expect(dataOf(page)).toMatchObject({ uid: "a", kind: "note", version: 1, content, deleted: false });
  });

  it("allows its own editor's styles by a number that changes", async () => {
    const user = await newAccount();
    const nonces = [];
    for (let i = 0; i < 2; i++) {
      const reply = await user.web("GET", "/notes/main");
      const { nonce } = dataOf<{ nonce: string }>(await reply.text());
      expect(reply.headers.get("Content-Security-Policy")).toContain(`style-src 'self' 'nonce-${nonce}'`);
      nonces.push(nonce);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
    expect((await user.web("GET", "/notes")).headers.get("Content-Security-Policy")).not.toContain("nonce-");
  });

  it("starts a new one without storing anything", async () => {
    const user = await newAccount();
    const location = (await user.web("GET", "/notes/new?kind=focus")).headers.get("Location")!;
    expect(location).toMatch(/\?kind=focus$/);
    expect(dataOf(await text(user.web("GET", location)))).toMatchObject({ kind: "focus", version: 0, content: "" });
    expect(await user.count()).toBe(1);
  });

  it("opens the Focus and Reminders cards on the fixed notes, or the older ones", async () => {
    const user = await newAccount();
    const links = async () => {
      const page = await text(user.web("GET", "/notes"));
      return ["focus", "reminder"].map((kind) => new RegExp(`data-desk="${kind}"[^>]*>\\s*<a href="([^"]*)"`).exec(page)?.[1]);
    };
    expect(await links()).toEqual(["/notes/focus?kind=focus", "/notes/reminders?kind=reminder"]);
    // Notes of those kinds from before: the one changed last.
    await user.put("old-f", "* [ ] one", 0, { kind: "focus" });
    await user.put("old-r", "[3pm] Call Sam", 0, { kind: "reminder" });
    expect(await links()).toEqual(["/notes/old-f", "/notes/old-r"]);
    // Once the fixed notes exist, they are the ones.
    await user.put("focus", "* [ ] two", 0);
    await user.put("reminders", "[4pm] Tea", 0);
    expect(await links()).toEqual(["/notes/focus?kind=focus", "/notes/reminders?kind=reminder"]);
    // An old link for a new Focus goes to the same place.
    expect((await user.web("GET", "/notes/new?kind=focus")).headers.get("Location")).toBe("/notes/focus?kind=focus");
  });

  it("has no Delete on the Focus and the Reminders, and one on other notes", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    expect(await text(user.web("GET", "/notes/a"))).toContain('id="delete"');
    for (const uid of ["focus", "reminders", "main"]) {
      expect(await text(user.web("GET", `/notes/${uid}`))).not.toContain('id="delete"');
    }
    // A fixed note that was deleted from elsewhere is made again by the next text typed.
    await user.put("focus", "* [ ] task", 0);
    await user.remove("focus");
    expect(dataOf(await text(user.web("GET", "/notes/focus")))).toMatchObject({ kind: "focus", version: 1, deleted: true });
    expect((await user.put("focus", "* [ ] task again", 1)).status).toBe(200);
    expect((await user.notes()).some((note) => note.uid === "focus")).toBe(true);
  });

  it("starts a new Reminder, with a hint that it rings in the desktop app", async () => {
    const user = await newAccount();
    const location = (await user.web("GET", "/notes/new?kind=reminder")).headers.get("Location")!;
    expect(location).toBe("/notes/reminders?kind=reminder");
    const page = await text(user.web("GET", location));
    expect(dataOf(page)).toMatchObject({ kind: "reminder", version: 0, content: "" });
    expect(page).toContain("They ring in the desktop app, not here.");
    // + Reminder takes the place of + on a Reminder, and on no other page.
    expect(page).toContain('id="write-reminder"');
    expect(page).toContain('<dialog id="reminder">');
    expect(page).not.toContain('id="add"');
    expect(await text(user.web("GET", "/notes/main"))).not.toContain('id="write-reminder"');
    // The kind is stored with the first save, and from then on the page does not need to be told.
    const uid = location.split("/").pop()!.split("?")[0]!;
    await user.put(uid, "[3pm] Call Sam", 0, { kind: "reminder" });
    expect(dataOf(await text(user.web("GET", `/notes/${uid}`)))).toMatchObject({ kind: "reminder", version: 1 });
    // "main" is always a note.
    expect(dataOf(await text(user.web("GET", "/notes/main?kind=reminder")))).toMatchObject({ kind: "note" });
  });

  it("does not show the text of a deleted note", async () => {
    const user = await newAccount();
    await user.save("a", "erased words");
    await user.remove("a");
    const page = await text(user.web("GET", "/notes/a"));
    expect(page).not.toContain("erased words");
    expect(dataOf(page)).toMatchObject({ deleted: true, content: "" });
  });

  it("has no Delete for the main note", async () => {
    const user = await newAccount();
    expect(await text(user.web("GET", "/notes/main"))).not.toContain('id="delete"');
    expect(await text(user.web("GET", "/notes/other"))).toContain('id="delete"');
  });
});

describe("the Focus settings", () => {
  const chosen = { minutes: 15, chars: 50 };
  const putFocus = (user: Awaited<ReturnType<typeof newAccount>>, json: unknown) =>
    user.call("PUT", "/api/v1/focus", { json });

  it("are the defaults until chosen, and come with the list", async () => {
    const user = await newAccount();
    const list = async () => (await (await user.list()).json<{ focus: unknown }>()).focus;
    expect(await list()).toEqual({ minutes: 20, chars: 40 });
    expect((await putFocus(user, chosen)).status).toBe(200);
    expect(await list()).toEqual(chosen);
  });

  it.each([{ ...chosen, minutes: 11 }, { ...chosen, chars: 20 }, { minutes: 15 }, null])(
    "take only the values offered: %j",
    async (json) => {
      const user = await newAccount();
      expect((await putFocus(user, json)).status).toBe(422);
      expect((await accountRow(user.id))!["focus_minutes"]).toBeNull();
    },
  );

  it("ignore the number of tasks an older client sends, which is no longer limited", async () => {
    const user = await newAccount();
    const reply = await putFocus(user, { ...chosen, tasks: 4 });
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual(chosen);
    expect(await accountRow(user.id)).toMatchObject({ focus_tasks: null });
  });

  it("fall back to the default for a length chosen before the choices changed", async () => {
    const user = await newAccount();
    await env.DB.prepare("UPDATE accounts SET focus_chars = 20 WHERE id = ?1").bind(user.id).run();
    const list = (await (await user.list()).json<{ focus: unknown }>()).focus;
    expect(list).toEqual({ minutes: 20, chars: 40 });
  });

  it("count as a write, and keep to the day's limit", async () => {
    const user = await newAccount();
    await setSetting("max_writes_day", 100);
    await env.DB.prepare("UPDATE accounts SET writes_today = 100, writes_day = date('now') WHERE id = ?1")
      .bind(user.id)
      .run();
    const reply = await putFocus(user, chosen);
    expect(reply.status).toBe(429);
    expect(await reply.json()).toEqual({ error: "daily limit reached" });
  });

  it("are saved by the account page", async () => {
    const user = await newAccount();
    const reply = await user.web("POST", "/account/focus", { form: { minutes: "30", chars: "30" } });
    expect(reply.headers.get("Location")).toBe("/account#focus");
    expect(await accountRow(user.id)).toMatchObject({ focus_minutes: 30, focus_chars: 30 });
    expect((await user.web("POST", "/account/focus", { form: { minutes: "1" } })).status).toBe(422);
  });
});

describe("X-Account", () => {
  it("is refused when it names another account than the credential's", async () => {
    const [alice, bob] = [await newAccount(), await newAccount()];
    for (const reply of [
      await alice.web("GET", "/api/v1/notes", { headers: { "X-Account": bob.id } }),
      await alice.list({ headers: { "X-Account": bob.id } }),
      await bob.web("PUT", "/api/v1/notes/a", {
        json: { content: "typed as alice", base_version: 0 },
        headers: { "X-Account": alice.id },
      }),
    ]) {
      expect(reply.status).toBe(401);
    }
    expect(await bob.count()).toBe(1);
    expect((await alice.web("GET", "/api/v1/notes", { headers: { "X-Account": alice.id } })).status).toBe(200);
  });
});
