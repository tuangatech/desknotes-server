// The frame of every page. Text goes in only through hono's html tag, which escapes it, and there
// are no inline scripts or styles: the Content Security Policy refuses them. A page's script gets
// its data as JSON in a block the browser does not run.

import type { Context } from "hono";
import { html, raw } from "hono/html";
import { loadSettings } from "../db/settings";
import type { AppEnv } from "../http/env";
import { logError } from "../http/errors";

export type Html = ReturnType<typeof html>;

/** Who the links at the top are for. */
export type Nav = "public" | "user" | "admin" | "brand" | "none";

export interface PageOptions {
  status?: number;
  /** A Set-Cookie for this reply. */
  cookie?: string;
  /** A script built from client/, such as "account". */
  app?: "list" | "note" | "account" | "admin";
  /** A plain script in public/, such as "/invite.js". */
  script?: string;
  /** Plain scripts in public/ that the built one needs first. */
  needs?: string[];
  nav?: Nav;
  /** The link of this page among those at the top. */
  current?: string;
  /** The footer of the public pages. */
  footer?: boolean;
  /** Read by the page's script. */
  data?: unknown;
  /** Names the look: "site", "app", "paper", "admin" or "auth". */
  layout?: "site" | "app" | "paper" | "admin" | "auth";
  /** A note's colour and kind, so that the page is drawn right from the start. */
  color?: string;
  kind?: string;
}

const APP_REPOSITORY = "https://github.com/tuangatech/desknotes";

const LINKS: Record<Nav, [string, string][]> = {
  public: [
    ["Download", "/download"],
    ["Guide", "/guide"],
    ["Sign in", "/signin"],
  ],
  user: [
    ["Notes", "/notes"],
    ["Guide", "/guide"],
    ["Account", "/account"],
  ],
  admin: [
    ["Dashboard", "/admin"],
    ["Accounts", "/admin/accounts"],
    ["Settings", "/admin/settings"],
    ["Log", "/admin/log"],
    ["2ndDesktop", "/admin/usage"],
    ["My notes", "/notes"],
  ],
  brand: [],
  none: [],
};

/** The banner and contact address an admin set. A page is shown without them if they cannot be read. */
async function siteTexts(c: Context<AppEnv>): Promise<{ banner: string; contact: string }> {
  try {
    const { banner, contact } = await loadSettings(c.env.DB);
    return { banner, contact };
  } catch (error) {
    logError(error);
    return { banner: "", contact: "" };
  }
}

/** The contact address as a link when it is an email address. */
export function contactLink(contact: string): Html {
  return /^[^\s@]+@[^\s@]+$/.test(contact) ? html`<a href="mailto:${contact}">${contact}</a>` : html`${contact}`;
}

function topNav(nav: Nav, current: string | undefined): Html | "" {
  if (nav === "none") return "";
  const home = nav === "public" || nav === "brand" ? "/" : nav === "admin" ? "/admin" : "/notes";
  return html`<nav class="top">
<a class="brand" href="${home}"><img src="/favicon.svg" alt="" width="28" height="28">
<span>DeskNotes${nav === "admin" ? html` <em class="badge">Admin</em>` : html`<span class="long"> Community</span>`}</span></a>
${LINKS[nav].map(
    ([label, href]) =>
      html`<a class="${href === "/signin" ? "button primary" : "link"}" href="${href}"${
        href === current ? raw(' aria-current="page"') : ""
      }>${label}</a>`,
  )}
</nav>`;
}

function footer(contact: string): Html {
  return html`<footer>
<a href="/guide">Guide</a>
<a href="${APP_REPOSITORY}" title="Source code and problem reports">GitHub</a>
<a href="/privacy">Privacy</a>
<a href="/terms">Terms</a>
${contact ? contactLink(contact) : ""}
</footer>`;
}

/** Data as a JSON block: "<" is escaped, so that no text can end the block. */
const dataBlock = (data: unknown): Html =>
  html`<script type="application/json" id="data">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>`;

/** A page, which no cache may keep. */
export async function page(c: Context<AppEnv>, title: string, body: Html, options: PageOptions = {}) {
  const { status = 200, cookie, app, script, needs = [], nav = "brand", current, data, layout = "app" } = options;
  const { banner, contact } = await siteTexts(c);
  const document = await html`<!doctype html>
<html lang="en" data-layout="${layout}"${options.color ? html` data-color="${options.color}"` : ""}${
    options.kind ? html` data-kind="${options.kind}"` : ""
  }>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${title} · DeskNotes</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/site.css">
</head>
<body>
${banner ? html`<p class="banner">${banner}</p>` : ""}
${topNav(nav, current)}
<main>
${body}
</main>
${options.footer ? footer(contact) : ""}
${data === undefined ? "" : dataBlock(data)}
${needs.map((path) => html`<script src="${path}"></script>`)}
${app ? html`<script src="/app/${app}.js" type="module"></script>` : ""}
${script ? html`<script src="${script}" type="module"></script>` : ""}
</body>
</html>`;
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(String(document), { status, headers });
}

/** A page that only says something, with a link onwards. */
export function message(
  c: Context<AppEnv>,
  title: string,
  text: string,
  status: number,
  link: [string, string] = ["/account", "Your account"],
) {
  return page(
    c,
    title,
    html`<section class="narrow card"><h1>${title}</h1><p>${text}</p><p><a href="${link[0]}">${link[1]}</a></p></section>`,
    { status },
  );
}

/** Sends the browser to another page, with a GET. */
export function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/** A stored time, shown in UTC until a page's script puts it in the viewer's time zone. */
export function time(stored: string): Html {
  return html`<time datetime="${stored.replace(" ", "T")}Z">${stored.slice(0, 16)} UTC</time>`;
}

/** A count of bytes, as KB or MB. */
export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
}
