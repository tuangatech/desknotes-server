// The admin pages: local times, the copy button, and the effect of the settings before saving.

import { requestsPerDay } from "../../src/notes/estimate";
import { copyButtons, localTimes, pageData } from "../dom";

localTimes();
copyButtons();

const fleet = pageData<{ computers: number; accounts: number }>();
const busy = document.querySelector<HTMLInputElement>('input[name="poll_busy_seconds"]');
const quiet = document.querySelector<HTMLInputElement>('input[name="poll_quiet_seconds"]');

if (fleet && busy && quiet) {
  const recompute = () => {
    // A field being typed in may hold nothing usable yet.
    if (!busy.checkValidity() || !quiet.checkValidity()) return;
    const estimate = requestsPerDay(fleet, Number(busy.value), Number(quiet.value));
    document.getElementById("estimate")!.textContent = String(estimate);
    (document.getElementById("estimate-bar") as HTMLProgressElement).value = Math.min(estimate, 100_000);
  };
  busy.addEventListener("input", recompute);
  quiet.addEventListener("input", recompute);
  // "Reset" puts the values back after this event.
  busy.form?.addEventListener("reset", () => setTimeout(recompute));
}
