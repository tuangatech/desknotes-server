// The line icons of the pages, as inline SVG: nothing is loaded for them.

import { raw } from "hono/html";

const PATHS = {
  plus: "M12 5v14M5 12h14",
  back: "M19 12H5M11 6l-6 6 6 6",
  pencil: "M4 20l1.2-4.5L16.500 4.200a2.100 2.100 0 0 1 3 3L8.500 18.500zM14 6.500l3 3",
  check: "M5 12.500l5 5L19 7",
  palette:
    "M12 21a9 9 0 0 1 0-18c4.97 0 9 3.582 9 8c0 1.06-.474 2.078-1.318 2.828c-.844.75-1.989 1.172-3.182 1.172h-2.5a2 2 0 0 0-1 3.750a1.300 1.300 0 0 1-1 2.250M8.500 10.500h.010M12.500 7.500h.010M16.500 10.500h.010",
  person: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8M4.500 20c1-4 4-6 7.500-6s6.500 2 7.500 6",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 12.500h8L17 7",
  note: "M6 3.500h8.500L19 8v12.500H6zM14 3.500v5h5M9 12.500h7M9 16h5",
  play: "M8 5l11 7-11 7z",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l1.500 2h-15zM10 20.500a2 2 0 0 0 4 0",
};

export const icon = (name: keyof typeof PATHS) =>
  raw(`<svg class="i i-${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`);
