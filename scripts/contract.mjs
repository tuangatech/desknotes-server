// scripts/contract.mjs
// Makes the desktop app's calls against a running server and checks the replies (design 13). Every
// reply, and every request the server accepts, is also held against schemas/api.schema.json.
//
//   npm run contract                                    a local server, with a throw-away account of its own
//   npm run contract -- --url https://<address> --token dn_…
//
// The second form is for staging: give it the token of an account made for this and nothing else. It
// leaves deleted notes behind, and cannot check the daily write limit, which needs the database.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Ajv2020 from "ajv/dist/2020.js";

const { values } = parseArgs({ options: { url: { type: "string" }, token: { type: "string" } } });
const url = (values.url ?? "http://127.0.0.1:8099").replace(/\/+$/, "");
const local = !values.token;

if (local && !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  console.error("Without --token the script makes its own account, which it can only do on a local server.");
  process.exit(1);
}

const root = fileURLToPath(new URL("..", import.meta.url));

/** Runs one of the project's Node programs, and stops the script if it fails. */
function run(script, ...args) {
  const path = fileURLToPath(new URL(script, import.meta.url));
  const result = spawnSync(process.execPath, [path, ...args], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${script} failed:\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

/** One statement on the local database. Only ever about the account this script made. */
const database = (sql) =>
  run("../node_modules/wrangler/bin/wrangler.js", "d1", "execute", "desknotes", "--local", "--command", sql);

const email = `contract-${randomBytes(6).toString("hex")}@example.com`;

/** A throw-away account, made the way a person would: a link, Accept, then a token. */
async function newToken() {
  const link = run("./invite.mjs", "--local", "--url", url, email).match(/#([A-Za-z0-9_-]{43})/)?.[1];
  const headers = { Origin: new URL(url).origin, "Content-Type": "application/x-www-form-urlencoded" };
  const accepted = await fetch(`${url}/invite`, { method: "POST", headers, body: `code=${link}` });
  const cookie = accepted.headers.getSetCookie()[0]?.split(";")[0];
  if (accepted.status !== 200 || !cookie) throw new Error(`accepting the invitation: ${accepted.status}`);
  const made = await fetch(`${url}/account/tokens`, {
    method: "POST",
    headers: { ...headers, Cookie: cookie },
    body: "name=contract",
  });
  const token = (await made.text()).match(/dn_[A-Za-z0-9_-]{43}/)?.[0];
  if (!token) throw new Error(`making a token: ${made.status}`);
  return token;
}

let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

const schema = JSON.parse(readFileSync(new URL("../schemas/api.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ allowUnionTypes: true });
ajv.addSchema(schema);

/** The names of the request and reply schemas of a call. */
function shapes(method, path, base) {
  if (base === "/api/v1/focus") return ["focusRequest", "focusSettings"];
  if (path === "") return [null, "listReply"];
  const byMethod = {
    GET: [null, "noteReply"],
    PUT: ["saveRequest", "saveReply"],
    PATCH: ["colorRequest", "colorReply"],
    DELETE: [null, "deleteReply"],
  };
  return byMethod[method];
}

let shapeFailures = 0;
const shapesSeen = new Set();

/** Says nothing when the value fits; a misfit is a failed check. */
function fits(name, value, where) {
  shapesSeen.add(name);
  if (ajv.validate(`${schema.$id}#/$defs/${name}`, value)) return;
  shapeFailures++;
  check(`${where} fits ${name}`, false, `${ajv.errorsText()} in ${JSON.stringify(value)?.slice(0, 200)}`);
}

const client = `contract-${randomBytes(4).toString("hex")}`;
let token;

/** A call as the app makes it. */
async function call(method, path, { json, headers, base = "/api/v1/notes" } = {}) {
  const reply = await fetch(`${url}${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "DesktopKit/0.0.0 (windows)",
      "X-Client": client,
      ...(json === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  const text = await reply.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // A 304 has none, and an error page is not JSON.
  }
  if (reply.status !== 304) {
    const [request, success] = shapes(method, path, base);
    const where = `${method} ${base}${path} ${reply.status}`;
    fits(reply.status === 200 ? success : "errorReply", body, where);
    if (reply.status === 200 && request) fits(request, json, where);
  }
  return { status: reply.status, headers: reply.headers, body };
}

/** A check of a reply's status and, when given, its error text. */
function expect(name, reply, status, error) {
  const ok = reply.status === status && (error === undefined || reply.body?.error === error);
  check(name, ok, `${reply.status} ${JSON.stringify(reply.body)}`);
}

const put = (uid, content, baseVersion = 0, more = {}) =>
  call("PUT", `/${uid}`, { json: { content, base_version: baseVersion, device: "windows", ...more } });

async function checks() {
  const list = await call("GET", "", { headers: { "X-Active": "1" } });
  expect("the list", list, 200);
  const limits = list.body?.client;
  check(
    "the list has account, client and notes with main",
    typeof list.body?.account === "string" &&
      limits?.max_notes > 0 &&
      limits?.max_note_chars > 0 &&
      list.body.notes.some((note) => note.uid === "main"),
    JSON.stringify(list.body),
  );
  const tag = list.headers.get("ETag");
  check("the list has an ETag and X-Poll-Seconds", !!tag && Number(list.headers.get("X-Poll-Seconds")) >= 15);
  const unchanged = await call("GET", "", { headers: { "If-None-Match": tag } });
  expect("an unchanged list", unchanged, 304);
  check("a 304 has X-Poll-Seconds too", !!unchanged.headers.get("X-Poll-Seconds"));

  const uid = `c-${randomBytes(6).toString("hex")}`;
  const created = await put(uid, "- [ ] first line\nsecond");
  check("creating a note", created.body?.version === 1 && created.body?.conflict === false, JSON.stringify(created.body));
  const read = await call("GET", `/${uid}`);
  check("reading it", read.body?.content === "- [ ] first line\nsecond" && read.body?.kind === "note");
  expect("an unchanged note", await call("GET", `/${uid}`, { headers: { "If-None-Match": read.headers.get("ETag") } }), 304);

  const rid = `c-${randomBytes(6).toString("hex")}`;
  await put(rid, "[3pm] Call Sam", 0, { kind: "reminder" });
  const reminder = await call("GET", `/${rid}`);
  check("a Reminder keeps its kind", reminder.body?.kind === "reminder", JSON.stringify(reminder.body));
  await call("DELETE", `/${rid}`);

  const saved = await put(uid, "a new text", 1);
  check("saving over it", saved.body?.version === 2 && saved.body?.conflict === false, JSON.stringify(saved.body));
  const stale = await put(uid, "from a stale copy", 1);
  check(
    "a save from a stale version reports the backup",
    stale.body?.conflict === true && typeof stale.body?.backup_id === "number",
    JSON.stringify(stale.body),
  );
  const painted = await call("PATCH", `/${uid}`, { json: { color: "green" } });
  check("colouring it", painted.body?.color === "green", JSON.stringify(painted.body));

  const settings = (json) => call("PUT", "", { base: "/api/v1/focus", json });
  const chosen = { minutes: 15, chars: 50 };
  const set = await settings(chosen);
  check("setting Focus", set.status === 200 && set.body?.minutes === 15, `${set.status} ${JSON.stringify(set.body)}`);
  check("the list has the Focus settings", (await call("GET", "")).body?.focus?.chars === chosen.chars);
  expect("a Focus setting not offered", await settings({ ...chosen, minutes: 7 }), 422, "invalid focus settings");
  await settings({ minutes: 20, chars: 40 });

  expect("a note that is not there", await call("GET", "/c-nothing"), 404, "no such note");
  expect("main cannot be deleted", await call("DELETE", "/main"), 403);
  const removed = await call("DELETE", `/${uid}`);
  check("DELETE with no body", removed.body?.deleted === true, `${removed.status}`);
  expect("a deleted note", await call("GET", `/${uid}`, { headers: { "If-None-Match": '"3"' } }), 410, "note deleted");

  expect("a note over max_note_chars", await put(`${uid}-long`, "x".repeat(limits.max_note_chars + 1)), 413, "note too long");

  const made = [];
  const live = (await call("GET", "")).body.notes.length;
  for (let i = live; i < limits.max_notes; i++) {
    made.push(`${uid}-${i}`);
    await put(made.at(-1), "filling");
  }
  expect("one note too many", await put(`${uid}-over`, "over"), 409, "note limit reached");
  for (const one of made) await call("DELETE", `/${one}`);

  const wrong = `dn_${randomBytes(32).toString("base64url")}`;
  expect("a wrong token", await call("GET", "", { headers: { Authorization: `Bearer ${wrong}` } }), 401, "unauthorized");

  if (local) {
    database(
      `UPDATE accounts SET writes_today = 1000000, writes_day = date('now') WHERE email = '${email}'`,
    );
    const over = await put("main", "one write too many");
    expect("over the daily write limit", over, 429, "daily limit reached");
    check("with Retry-After 3600", over.headers.get("Retry-After") === "3600");
    expect("reading still works then", await call("GET", ""), 200);
  } else {
    console.log("skip the daily write limit: it needs the database");
  }

  const unseen = Object.keys(schema.$defs).filter(
    (name) => /(Request|Reply|Settings)$/.test(name) && !shapesSeen.has(name),
  );
  check("every request and reply schema was used", unseen.length === 0, unseen.join(", "));
  check("every message fits its schema", shapeFailures === 0, `${shapeFailures} did not`);

  // Last: the account stays limited for a minute.
  let limited = null;
  for (let i = 0; i < 400 && !limited; i++) {
    const reply = await call("GET", "");
    if (reply.status !== 200) limited = reply;
  }
  // Cloudflare's limit counts loosely, so a deployed server may let them all pass.
  if (!limited && !local) console.log("skip too many requests: 400 calls were all let through");
  else {
    check(
      "too many requests",
      limited?.status === 429 && limited.headers.get("Retry-After") === "60" && limited.body?.error === "too many requests",
      `${limited?.status ?? "never refused"}`,
    );
  }
}

try {
  token = values.token ?? (await newToken());
  await checks();
} catch (error) {
  check("the script ran to the end", false, error.cause?.message ?? error.message);
} finally {
  if (local) {
    try {
      database(`DELETE FROM accounts WHERE email = '${email}'`);
    } catch (error) {
      console.error(`The account ${email} could not be removed: ${error.message}`);
    }
  }
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
