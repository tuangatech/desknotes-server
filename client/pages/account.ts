// The account page: local times, copy buttons, "Download my data", and tidying up on the way out.
// Also loaded where a key or token is shown, and where an admin is asked to sign in again.

import { copyButtons, localTimes, pageData } from "../dom";
import { download } from "../download";
import { sendDrafts } from "../leftover";
import { connect } from "../server";
import { drafts, forgetAccount } from "../store";

localTimes();
copyButtons();
download();

const account = pageData<{ account: string }>()?.account;

/** The forms that end this browser's session. */
const LEAVING = ["/logout", "/account/signout", "/account/delete"];

// Signing out sends what is unsent, warns about what cannot be sent, and removes what was kept.
for (const form of document.querySelectorAll<HTMLFormElement>("form")) {
  if (!account || !LEAVING.includes(form.getAttribute("action") ?? "")) continue;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // The server turns a wrong word down: nothing is to be removed then.
    const typed = form.querySelector<HTMLInputElement>('input[name="confirm"]');
    if (typed && typed.value.trim().toLowerCase() !== "delete") return form.submit();
    if (drafts(account).length > 0) {
      const { unsent } = await sendDrafts(account, connect(account));
      const sure = unsent === 0 || confirm("Some text could not be saved and will be lost. Go on?");
      if (!sure) return;
    }
    forgetAccount(account);
    form.submit();
  });
}
