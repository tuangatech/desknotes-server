// What can be changed without a release (spec 10.3).

import { Hono, type Context } from "hono";
import { html } from "hono/html";
import { fleet, saveSettings, settingRows, type SettingChange } from "../db/admin";
import { forgetSettings } from "../db/settings";
import type { AppEnv } from "../http/env";
import { requestsPerDay } from "../notes/estimate";
import { parseSetting, resolveSettings, SETTINGS, type SettingName } from "../settings";
import { formOf } from "../web/guard";
import { redirect } from "../web/page";
import { adminPage } from "./view";

type Group = [string, [SettingName, string][]];

const LEFT: Group[] = [
  [
    "Sync",
    [
      ["poll_busy_seconds", "Check while another device is in use (seconds)"],
      ["poll_quiet_seconds", "Check otherwise (seconds)"],
    ],
  ],
  [
    "App",
    [
      ["latest_app", "Offer an update to apps older than"],
      ["min_app", "Say an update is needed to apps older than"],
      ["notice", "Notice shown in the app"],
    ],
  ],
  [
    "Website",
    [
      ["banner", "Banner on every page"],
      ["contact", "Contact address"],
    ],
  ],
];

const RIGHT: Group[] = [
  [
    "Free plan limits, for every account",
    [
      ["max_notes", "Notes"],
      ["max_note_chars", "Characters a note"],
      ["max_backups", "Backups a note"],
      ["deleted_days", "Days a deleted note is kept"],
      ["note_storage_mb", "Note text, MB"],
      ["backup_storage_mb", "Backups, MB"],
      ["max_writes_day", "Saves a day"],
    ],
  ],
];

/** The default and what is allowed, under a setting's name. */
function hint(name: SettingName): string {
  const setting = SETTINGS[name];
  const base = `default ${setting.default === "" ? "none" : setting.default}`;
  if (setting.type === "number") return `${base} · ${setting.min} to ${setting.max}`;
  if (setting.type === "text") return `${base} · at most ${setting.maxLength} characters`;
  return `${base} · as 1.2.3`;
}

function field(name: SettingName, label: string, value: string) {
  const setting = SETTINGS[name];
  const input =
    setting.type === "number"
      ? html`<input type="number" name="${name}" value="${value}" min="${setting.min}" max="${setting.max}" required>`
      : setting.type === "text"
        ? html`<input type="text" name="${name}" value="${value}" maxlength="${setting.maxLength}">`
        : html`<input type="text" name="${name}" value="${value}" pattern="\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}" placeholder="none">`;
  return html`<label class="setting"><span><strong>${label}</strong><br><span class="soft small">${name} · ${hint(name)}</span></span>${input}</label>`;
}

async function settingsPage(c: Context<AppEnv>, typed: Record<string, string> | null, errors: string[] = []) {
  const [rows, computers] = await Promise.all([settingRows(c.env.DB), fleet(c.env.DB)]);
  const current = resolveSettings(rows);
  const estimate = requestsPerDay(computers, current.poll_busy_seconds, current.poll_quiet_seconds);
  const group = ([title, fields]: Group) =>
    html`<section class="card"><h2>${title}</h2>${fields.map(([name, label]) =>
      field(name, label, typed?.[name] ?? String(current[name])),
    )}</section>`;

  return adminPage(
    c,
    "Settings",
    "/admin/settings",
    html`<h1 class="sr">Settings</h1>
${errors.length > 0 ? html`<p class="error" role="alert">Nothing was saved. Not allowed: ${errors.join(", ")}.</p>` : ""}
<form method="post" action="/admin/settings" class="settings">
<div>${LEFT.map(group)}</div>
<div>${RIGHT.map(group)}
<section class="card estimate"><h2>Effect, before you save</h2>
<p class="soft small">For the ${computers.computers} computers now connected, if each is awake 8 hours a day.</p>
<p>Requests a day: about <strong id="estimate">${estimate}</strong> of 100 000</p>
<progress id="estimate-bar" max="100000" value="${Math.min(estimate, 100_000)}"></progress>
<p class="soft small">Lowering a limit never cuts a note or deletes a live one. A change takes up to a minute to apply.</p>
</section></div>
<div class="actions whole"><button class="primary">Save changes</button><button type="reset">Reset</button></div>
</form>`,
    computers,
    errors.length > 0 ? 422 : 200,
  );
}

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get("/", (c) => settingsPage(c, null));

settingsRoutes.post("/", async (c) => {
  const form = await formOf(c);
  const current = resolveSettings(await settingRows(c.env.DB));
  const names = Object.keys(SETTINGS) as SettingName[];
  const typed = Object.fromEntries(names.map((name) => [name, (form.get(name) ?? String(current[name])).trim()]));

  const errors: string[] = [];
  const changes: SettingChange[] = [];
  for (const name of names) {
    const value = parseSetting(name, typed[name]!);
    if (value === undefined) errors.push(name);
    else if (value !== current[name]) {
      changes.push({
        name,
        store: value === SETTINGS[name].default ? null : String(value),
        from: String(current[name]),
        to: String(value),
      });
    }
  }
  if (errors.length > 0) return settingsPage(c, typed, errors);
  await saveSettings(c.env.DB, c.get("session").owner.email, changes);
  forgetSettings();
  return redirect("/admin/settings");
});
