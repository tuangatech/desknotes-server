// Times in the viewer's time zone, and "Download my data": the export is read in small pieces and
// put together here, so that no request takes much of the server's time.

for (const element of document.querySelectorAll("time[datetime]")) {
  element.textContent = new Date(element.dateTime).toLocaleString();
}

const button = document.getElementById("download");
const status = document.getElementById("download-status");

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** One reply of the export, or null when the note has gone meanwhile. Waits when told to. */
async function get(path) {
  for (;;) {
    const reply = await fetch(path, { headers: { Accept: "application/json" } });
    if (reply.status === 429) {
      const seconds = Number(reply.headers.get("Retry-After")) || 60;
      status.textContent = `Too many requests. Waiting ${seconds} seconds, then carrying on…`;
      await sleep(seconds);
      continue;
    }
    if (reply.status === 404) return null;
    if (!reply.ok) throw new Error(`the server answered ${reply.status}`);
    return reply.json();
  }
}

/** Every backup of one note. */
async function backupsOf(path) {
  const backups = [];
  let after = 0;
  while (after !== null) {
    const page = await get(`${path}/backups?after=${after}`);
    if (!page) break;
    backups.push(...page.backups);
    after = page.next;
  }
  return backups;
}

async function collect() {
  const overview = await get("/account/export");
  const notes = [];
  for (const [index, listed] of overview.notes.entries()) {
    status.textContent = `Note ${index + 1} of ${overview.notes.length}…`;
    const path = `/account/export/notes/${listed.uid}`;
    const note = await get(path);
    if (note) notes.push({ ...note, backups: listed.backups > 0 ? await backupsOf(path) : [] });
  }
  return {
    exported_at: new Date().toISOString(),
    account: overview.account,
    computers: overview.computers,
    notes,
  };
}

function save(data) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  link.download = `desknotes-data-${data.exported_at.slice(0, 10)}.json`;
  link.click();
  // Not at once: some browsers read the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

if (button) {
  button.disabled = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      save(await collect());
      status.textContent = "Saved to your downloads.";
    } catch (error) {
      status.textContent = `The download failed: ${error.message}. Try again.`;
    }
    button.disabled = false;
  });
}
