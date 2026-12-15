// The calls to /api/v1 with the session cookie, and how often to ask (spec 8.2): X-Client, X-Active,
// X-Poll-Seconds, and X-Account so that the server refuses another account's cookie.

import type { Reply } from "./sync";

const DEFAULT_SECONDS = 30;
const MIN_SECONDS = 15;
const MAX_SECONDS = 3600;
const CLIENT_KEY = "desknotes:client";
/** Set by a page that reloads itself: the load that follows is nobody turning to it. */
const QUIET_KEY = "desknotes:quiet";
/** Browsers refuse a keepalive body over 64 KB. */
const KEEPALIVE_BYTES = 60_000;

/** This browser's id, made once. */
function clientId(): string {
  try {
    const kept = localStorage.getItem(CLIENT_KEY);
    if (kept && /^[a-z0-9-]{1,36}$/.test(kept)) return kept;
    const made = crypto.randomUUID();
    localStorage.setItem(CLIENT_KEY, made);
    return made;
  } catch {
    return `web-${Math.random().toString(36).slice(2, 12)}`;
  }
}

function quietLoad(): boolean {
  try {
    const quiet = sessionStorage.getItem(QUIET_KEY) === "1";
    sessionStorage.removeItem(QUIET_KEY);
    return quiet;
  } catch {
    return false;
  }
}

/** Reloads because something changed elsewhere, without counting as use. */
export function quietReload(): void {
  try {
    sessionStorage.setItem(QUIET_KEY, "1");
  } catch {
    // It then counts as use, which only means more polling.
  }
  location.reload();
}

export interface Call {
  json?: unknown;
  headers?: Record<string, string>;
}

export function connect(account: string) {
  const id = clientId();
  // How often the page was turned to, and the latest of those the server has heard of.
  let used = quietLoad() || document.hidden ? 0 : 1;
  let told = 0;
  let wait = DEFAULT_SECONDS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ask: (() => void) | undefined;
  let away = false;

  function rearm(): void {
    if (!ask) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      rearm();
      // Hidden, the page asks nothing.
      if (!document.hidden) ask?.();
    }, wait * 1000);
  }

  async function call(method: string, path: string, { json, headers = {} }: Call = {}): Promise<Reply> {
    const carried = used > told ? used : 0;
    const body = json === undefined ? null : JSON.stringify(json);
    let reply: Response;
    try {
      reply = await fetch(`/api/v1${path}`, {
        method,
        body,
        // A save must still go out as the page is hidden or closed.
        keepalive: document.hidden && new Blob([body ?? ""]).size < KEEPALIVE_BYTES,
        headers: {
          "X-Client": id,
          "X-Account": account,
          ...(carried ? { "X-Active": "1" } : {}),
          ...(body === null ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
      });
    } catch {
      return { status: 0, retryAfter: null, body: null };
    }
    const { status } = reply;
    // A refused sign-in, a limit or a failing server has not noted it: the next call says it again.
    if (carried && status < 500 && status !== 401 && status !== 429) told = Math.max(told, carried);

    const seconds = Number(reply.headers.get("X-Poll-Seconds") ?? "");
    if (seconds > 0) {
      wait = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, seconds));
      rearm();
    }
    const retryAfter = Number(reply.headers.get("Retry-After")) || null;
    const parsed = (await reply.json().catch(() => null)) as Record<string, unknown> | null;
    return { status, retryAfter, body: parsed };
  }

  return {
    call,
    /** Asks on the server's timer, and at once when the page is turned to again. */
    watch(onTurn: () => void, onTimer: () => void): void {
      ask = onTimer;
      rearm();
      const turned = () => {
        used += 1;
        onTurn();
      };
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) turned();
      });
      // Only a focus that follows its loss counts.
      window.addEventListener("blur", () => {
        away = true;
      });
      window.addEventListener("focus", () => {
        if (away) turned();
        away = false;
      });
      window.addEventListener("online", onTurn);
    },
  };
}
