// "Download my data": the export is read in small pieces and put together here, so that no request
// takes much of the server's time (design 4.9).

interface Overview {
  account: unknown;
  computers: unknown;
  notes: { uid: string; backups: number }[];
}

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** One reply of the export, or null when the note has gone meanwhile. Waits when told to. */
async function get<T>(path: string, say: (text: string) => void): Promise<T | null> {
  for (;;) {
    const reply = await fetch(path, { headers: { Accept: "application/json" } });
    if (reply.status === 429) {
      const seconds = Number(reply.headers.get("Retry-After")) || 60;
      say(`Too many requests. Waiting ${seconds} seconds, then carrying on…`);
      await sleep(seconds);
      continue;
    }
    if (reply.status === 404) return null;
    if (!reply.ok) throw new Error(`the server answered ${reply.status}`);
    return (await reply.json()) as T;
  }
}

/** Every backup of one note. */
async function backupsOf(path: string, say: (text: string) => void): Promise<unknown[]> {
  const backups: unknown[] = [];
  let after: number | null = 0;
  while (after !== null) {
    const page: { backups: unknown[]; next: number | null } | null = await get(`${path}/backups?after=${after}`, say);
    if (!page) break;
    backups.push(...page.backups);
    after = page.next;
  }
  return backups;
}

async function collect(say: (text: string) => void) {
  const overview = await get<Overview>("/account/export", say);
  if (!overview) throw new Error("the server answered 404");
  const notes: unknown[] = [];
  for (const [index, listed] of overview.notes.entries()) {
    say(`Note ${index + 1} of ${overview.notes.length}…`);
    const path = `/account/export/notes/${listed.uid}`;
    const note = await get<object>(path, say);
    if (note) notes.push({ ...note, backups: listed.backups > 0 ? await backupsOf(path, say) : [] });
  }
  return { exported_at: new Date().toISOString(), account: overview.account, computers: overview.computers, notes };
}

function save(data: { exported_at: string }): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  link.download = `desknotes-data-${data.exported_at.slice(0, 10)}.json`;
  link.click();
  // Not at once: some browsers read the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function download(): void {
  const button = document.querySelector<HTMLButtonElement>("#download");
  const status = document.getElementById("download-status");
  if (!button || !status) return;
  const say = (text: string) => {
    status.textContent = text;
  };
  button.disabled = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      save(await collect(say));
      say("Saved to your downloads.");
    } catch (error) {
      say(`The download failed: ${(error as Error).message}. Try again.`);
    }
    button.disabled = false;
  });
}
