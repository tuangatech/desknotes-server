// Requests a day for the computers now connected (design 9), for the settings page: both the server
// and the page's script use it, so that the effect of a change is seen before it is saved.

/** Assumed: how long a computer is awake, and for how much of it another device is in use. */
const AWAKE_HOURS = 8;
const BUSY_HOURS = 2;
/** Assumed: saves, reading changed notes, starts, clicks and the web page, for each account. */
const OTHER_REQUESTS = 450;

export interface Fleet {
  /** Accounts with a computer. */
  accounts: number;
  computers: number;
}

export function requestsPerDay({ accounts, computers }: Fleet, busySeconds: number, quietSeconds: number): number {
  const awake = computers * AWAKE_HOURS;
  const busy = Math.min(accounts * BUSY_HOURS, awake);
  return Math.round((busy * 3600) / busySeconds + ((awake - busy) * 3600) / quietSeconds + accounts * OTHER_REQUESTS);
}
