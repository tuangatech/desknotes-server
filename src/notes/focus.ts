// The Focus settings of an account (spec 9.5): what may be chosen, and what applies. The server
// stores them and never applies them to a note's text.

export const FOCUS_CHOICES = {
  minutes: [10, 15, 20, 30],
  tasks: [3, 4, 5],
  chars: [20, 30, 40],
} as const;

export interface FocusSettings {
  minutes: number;
  tasks: number;
  chars: number;
}

export const FOCUS_DEFAULTS: FocusSettings = { minutes: 20, tasks: 3, chars: 30 };

const NAMES = ["minutes", "tasks", "chars"] as const;

const allowed = (name: keyof FocusSettings, value: unknown): value is number =>
  (FOCUS_CHOICES[name] as readonly unknown[]).includes(value);

/** All three values, each one of the choices, or null. */
export function parseFocus(input: Record<string, unknown> | null): FocusSettings | null {
  if (!input) return null;
  const { minutes, tasks, chars } = input;
  if (!allowed("minutes", minutes) || !allowed("tasks", tasks) || !allowed("chars", chars)) return null;
  return { minutes, tasks, chars };
}

/** The settings in force for what an account's row holds: the default for what it does not. */
export function focusFrom(stored: Partial<Record<keyof FocusSettings, number | null>>): FocusSettings {
  const value = (name: keyof FocusSettings) => {
    const own = stored[name];
    return allowed(name, own) ? own : FOCUS_DEFAULTS[name];
  };
  return Object.fromEntries(NAMES.map((name) => [name, value(name)])) as unknown as FocusSettings;
}
