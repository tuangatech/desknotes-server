// src/settings.ts
// Every setting's default and allowed range (design 4.5, spec 10.3). The database holds a row
// only for a value an admin changed.

interface NumberSetting {
  type: "number";
  default: number;
  min: number;
  max: number;
}

interface TextSetting {
  type: "text";
  default: string;
  maxLength: number;
}

/** A version such as 1.2.3, or "" for none. */
interface VersionSetting {
  type: "version";
  default: string;
}

const number = (value: number, min: number, max: number): NumberSetting => ({
  type: "number",
  default: value,
  min,
  max,
});
const text = (maxLength: number): TextSetting => ({ type: "text", default: "", maxLength });
const version: VersionSetting = { type: "version", default: "" };

export const SETTINGS = {
  max_accounts: number(50, 1, 1000),
  poll_busy_seconds: number(30, 15, 300),
  poll_quiet_seconds: number(300, 30, 3600),
  latest_app: version,
  min_app: version,
  notice: text(200),
  banner: text(200),
  contact: text(200),
  max_notes: number(7, 1, 20),
  max_note_chars: number(20_000, 1_000, 100_000),
  max_backups: number(20, 5, 50),
  deleted_days: number(7, 1, 30),
  note_storage_mb: number(2, 1, 20),
  backup_storage_mb: number(5, 1, 50),
  max_writes_day: number(1_000, 100, 20_000),
} as const;

export type SettingName = keyof typeof SETTINGS;

export type Settings = {
  [Name in SettingName]: (typeof SETTINGS)[Name] extends NumberSetting ? number : string;
};

/** Bytes in the "MB" of the storage limits. */
export const MB = 1024 * 1024;

/** Fixed, so not settings (design 4.5). Requests a minute are in wrangler.jsonc. */
export const MAX_TOKENS = 10;
export const MAX_BODY_BYTES = MB;

/** The stored value as the setting's type, or undefined when it is not allowed. */
function parse(name: SettingName, raw: string): number | string | undefined {
  const setting = SETTINGS[name];
  switch (setting.type) {
    case "number": {
      const value = Number(raw);
      const allowed = Number.isInteger(value) && value >= setting.min && value <= setting.max;
      return allowed ? value : undefined;
    }
    case "text":
      return [...raw].length <= setting.maxLength ? raw : undefined;
    case "version":
      return raw === "" || /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(raw) ? raw : undefined;
  }
}

/** The settings in force: the defaults, with the changed values that are allowed. */
export function resolveSettings(rows: readonly { name: string; value: string }[]): Settings {
  const stored = new Map(rows.map((row) => [row.name, row.value]));
  const entries = (Object.keys(SETTINGS) as SettingName[]).map((name) => {
    const raw = stored.get(name);
    const value = raw === undefined ? undefined : parse(name, raw);
    return [name, value ?? SETTINGS[name].default];
  });
  return Object.fromEntries(entries) as Settings;
}
