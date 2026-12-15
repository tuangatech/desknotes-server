// Small helpers over the DOM. Text goes in as text, never as markup.

export function el<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

/** A new element with a class and children; a string child is text. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

/** The data the server put in the page. */
export function pageData<T>(): T | null {
  const block = document.getElementById("data");
  return block ? (JSON.parse(block.textContent ?? "null") as T) : null;
}

/** A stored time: the time of day for today, else the date, with the year when it is not this one. */
export function when(saved: string | null, now = new Date()): string {
  if (!saved) return "";
  const at = new Date(saved.includes("T") ? saved : `${saved.replace(" ", "T")}Z`);
  if (Number.isNaN(at.getTime())) return "";
  if (at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const year = at.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric", year });
}

/** Puts the server's UTC times into the viewer's time zone. */
export function localTimes(): void {
  for (const element of document.querySelectorAll("time[datetime]")) {
    element.textContent = when(element.getAttribute("datetime"));
  }
}

/** The buttons that copy a key, token or link. */
export function copyButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
    const source = document.getElementById(button.dataset["copy"] ?? "");
    if (!source || !navigator.clipboard) continue;
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(source.textContent ?? "");
        button.textContent = "Copied";
      } catch {
        button.textContent = "Select the text and copy it";
      }
    });
  }
}
