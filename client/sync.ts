// Keeping one note in step with the server (spec 8). No DOM: the page gives it the editor, the draft
// store and the calls.

export interface Reply {
  /** 0 when there was no answer. */
  status: number;
  retryAfter: number | null;
  body: Record<string, unknown> | null;
}

export interface Calls {
  read(version: number): Promise<Reply>;
  save(content: string, baseVersion: number): Promise<Reply>;
}

export interface Draft {
  text: string;
  /** The version the text was based on, 0 if never stored. */
  base: number;
}

export interface Screen {
  /** Shows text from the server, keeping the cursor where it was in the text. */
  show(text: string): void;
  /** True while an input method is composing a character. */
  composing(): boolean;
  /** Stores the unsent text, or forgets it. */
  keep(draft: Draft | null): void;
  /** The text, the status or a notice may have changed. */
  changed(): void;
  /** A save was stored by the server. */
  stored?(): void;
}

export interface Start {
  version: number;
  /** The server's text; "" for a deleted note. */
  content: string;
  deleted: boolean;
  draft: Draft | null;
  maxChars: number;
}

const IDLE_MS = 1_000;
const MAX_WAIT_MS = 10_000;
const JUST_NOW_MS = 60_000;
const BACKOFF_MS = [5_000, 10_000, 30_000, 60_000];

const REFUSED: Record<string, string> = {
  "note limit reached": "Not saved: note limit reached",
  "too many deleted notes": "Not saved: too many deleted notes",
  "account storage full": "Not saved: account storage full",
  "note too long": "Too long to save",
};

/** Characters are code points, as the server counts them. */
const chars = (text: string) => [...text].length;

export class NoteSync {
  private text: string;
  /** The server's text, as far as it is known. */
  private synced: string;
  /** The version the text is based on. */
  private base: number;
  /** The newest version that was put on screen, asked about with If-None-Match. */
  private seen: number;
  private deletedThere: boolean;
  private signedOut = false;
  private stopped = false;
  private offline = false;
  private refused: { text: string; reason: string } | null = null;
  /** No save before this, after a network or server error. */
  private backoffUntil = 0;
  /** No save, or no read, before these, after a 429. */
  private savesWaitUntil = 0;
  private readsWaitUntil = 0;
  private dailyLimit = false;
  private retries = 0;
  private savedAt: number | null = null;
  private updated = false;
  private clashed = false;
  private inflight = false;
  private again = false;
  private saves = 0;
  private sending: Promise<void> | null = null;
  private polling = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private maxTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly maxChars: number;

  constructor(
    start: Start,
    private readonly calls: Calls,
    private readonly screen: Screen,
  ) {
    const { version, content, deleted, draft, maxChars } = start;
    this.maxChars = maxChars;
    this.synced = content;
    this.seen = version;
    this.deletedThere = deleted;
    // Unsent text of an earlier visit is sent again, on the version it was based on.
    const unsent = draft !== null && draft.text !== content;
    this.text = unsent ? draft.text : content;
    this.base = unsent ? draft.base : version;
    if (draft && !unsent) screen.keep(null);
  }

  /** The text to show. */
  get value(): string {
    return this.text;
  }

  get version(): number {
    return this.base;
  }

  get deleted(): boolean {
    return this.deletedThere;
  }

  get conflict(): boolean {
    return this.clashed;
  }

  dismissConflict(): void {
    this.clashed = false;
    this.screen.changed();
  }

  /** Whether there is text the server does not have. A new note that is blank has nothing to send. */
  get dirty(): boolean {
    return this.text !== this.synced && !(this.base === 0 && !/\S/.test(this.text));
  }

  /** The text was typed or ticked. */
  edited(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.updated = false;
    if (this.refused && this.refused.text !== text) this.refused = null;
    this.remember();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.push(), IDLE_MS);
    this.maxTimer ??= setTimeout(() => void this.push(), MAX_WAIT_MS);
    this.screen.changed();
    // Typing was undone: what was passed over meanwhile is fetched now.
    if (!this.dirty) void this.poll();
  }

  /** Sends what is unsent. Resolves when nothing more is being sent. */
  push(): Promise<void> {
    if (this.sending) {
      this.again = true;
      return this.sending;
    }
    this.sending = this.run();
    return this.sending;
  }

  /** The page is shown again, has the focus, or the network is back. */
  wake(): void {
    this.backoffUntil = 0;
    // There may be room by now.
    if (this.refused?.reason === "note limit reached") this.refused = null;
    void this.push();
    void this.poll();
  }

  /** The page is leaving: nothing more is sent or fetched. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.idleTimer);
    clearTimeout(this.maxTimer);
    clearTimeout(this.retryTimer);
  }

  status(): { text: string; problem: boolean } {
    const problem = (text: string) => ({ text, problem: true });
    const fine = (text: string) => ({ text, problem: false });
    if (this.signedOut) return problem("Signed out");
    if (this.dirty) {
      if (this.dailyLimit && Date.now() < this.savesWaitUntil) return problem("Daily limit reached, saving later");
      if (this.tooLong()) return problem("Too long to save");
      if (this.refused) return problem(REFUSED[this.refused.reason] ?? "Can’t save");
      if (this.offline) return problem("Not saved, retrying…");
      return fine("Unsaved changes");
    }
    if (this.offline) return problem("Can’t reach the server");
    if (this.updated) return fine("Updated");
    if (this.savedAt === null) return fine("");
    return fine(Date.now() - this.savedAt < JUST_NOW_MS ? "Saved · just now" : "Saved");
  }

  /** Over the limit, and longer than what is stored: a long text may still be shortened. */
  private tooLong(): boolean {
    if (this.text.length <= this.maxChars) return false;
    const length = chars(this.text);
    return length > this.maxChars && length > chars(this.synced);
  }

  private remember(): void {
    this.screen.keep(this.dirty ? { text: this.text, base: this.base } : null);
  }

  private async run(): Promise<void> {
    do {
      this.again = false;
      // Always awaited, so `sending` is set before it is cleared below.
      await this.sendOnce();
    } while (this.again);
    this.sending = null;
  }

  private async sendOnce(): Promise<void> {
    clearTimeout(this.idleTimer);
    clearTimeout(this.maxTimer);
    this.maxTimer = undefined;
    if (this.stopped || this.signedOut) return;
    if (!this.dirty) return this.remember();
    if (Date.now() < Math.max(this.backoffUntil, this.savesWaitUntil)) return;
    if (this.tooLong() || this.refused?.text === this.text) return this.screen.changed();

    const sent = this.text;
    this.inflight = true;
    this.saves += 1;
    let reply: Reply;
    try {
      reply = await this.calls.save(sent, this.base);
    } catch {
      reply = { status: 0, retryAfter: null, body: null };
    }
    this.inflight = false;
    if (this.stopped) return;
    this.saved(reply, sent);
  }

  private saved(reply: Reply, sent: string): void {
    const { status, body } = reply;
    const error = typeof body?.["error"] === "string" ? body["error"] : "";
    let storedNow = false;
    if (status === 200 && typeof body?.["version"] === "number") {
      this.reached();
      const version = body["version"];
      // Version 0: blank text for a note the server has not stored. It counts as sent.
      if (version > 0) {
        this.base = this.seen = version;
        this.deletedThere = false;
        storedNow = true;
      }
      this.synced = sent;
      this.savedAt = Date.now();
      if (body["conflict"] === true) this.clashed = true;
    } else if (status === 401) {
      this.signedOut = true;
    } else if (status === 429) {
      const wait = (reply.retryAfter ?? 60) * 1000;
      this.savesWaitUntil = Date.now() + wait;
      // After the day's limit, reading goes on.
      this.dailyLimit = error === "daily limit reached";
      if (!this.dailyLimit) this.readsWaitUntil = this.savesWaitUntil;
      this.retryIn(wait);
    } else if (status === 404 && error === "no such note") {
      // Blank text for a note that is gone for good: there is nothing to keep.
      this.reached();
      this.synced = sent;
      this.deletedThere = true;
    } else if (status >= 400 && status < 500 && status !== 404 && status !== 408) {
      this.reached();
      this.refused = { text: sent, reason: error };
    } else {
      this.unreachable();
    }
    this.remember();
    this.screen.changed();
    if (storedNow) this.screen.stored?.();
  }

  /** Asks whether the note has changed elsewhere. */
  async poll(): Promise<void> {
    if (this.stopped || this.signedOut || this.polling || this.inflight) return;
    // A note that was never stored has nothing to read.
    if (this.base === 0 || Date.now() < this.readsWaitUntil) return;
    this.polling = true;
    const saves = this.saves;
    let reply: Reply;
    try {
      reply = await this.calls.read(this.seen);
    } catch {
      reply = { status: 0, retryAfter: null, body: null };
    }
    this.polling = false;
    // A save overtook this reply: it may be older than what the server has now.
    if (this.stopped || this.inflight || this.saves !== saves) return;

    const { status, body } = reply;
    const wasOffline = this.offline;
    if (status === 200 && typeof body?.["content"] === "string" && typeof body["version"] === "number") {
      this.reached();
      if (this.screen.composing()) return;
      this.deletedThere = false;
      // Arriving text never replaces unsent typing.
      if (this.text === this.synced) {
        const content = body["content"];
        if (content !== this.text) {
          this.text = content;
          this.screen.show(content);
          this.updated = true;
        }
        this.synced = content;
        this.base = this.seen = body["version"];
        this.remember();
      }
    } else if (status === 304) {
      this.reached();
    } else if (status === 410 || (status === 404 && body?.["error"] === "no such note")) {
      this.reached();
      // Unsent text brings it back.
      if (this.dirty) void this.push();
      else this.deletedThere = true;
    } else if (status === 401) {
      this.signedOut = true;
    } else if (status === 429) {
      this.readsWaitUntil = Date.now() + (reply.retryAfter ?? 60) * 1000;
    } else {
      // Only noted: the wait and the retry belong to saves, and a poll comes round anyway.
      this.offline = true;
    }
    this.screen.changed();
    if (wasOffline && !this.offline && this.dirty) void this.push();
  }

  /** The server answered: forget the backoff. */
  private reached(): void {
    this.offline = false;
    this.retries = 0;
    this.backoffUntil = 0;
  }

  private unreachable(): void {
    this.offline = true;
    const wait = BACKOFF_MS[Math.min(this.retries, BACKOFF_MS.length - 1)]!;
    this.retries += 1;
    this.backoffUntil = Date.now() + wait;
    this.retryIn(wait);
  }

  private retryIn(ms: number): void {
    clearTimeout(this.retryTimer);
    // A little late, so that a timer that fires early does not find the wait unfinished.
    this.retryTimer = setTimeout(() => void this.push(), ms + 50);
  }
}
