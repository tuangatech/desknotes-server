// The limits of a Focus, applied while typing (spec 9.5). The server never applies them.
// Pure functions, no DOM. The desktop app holds an unchanged copy: fix a rule here, then copy.
// A plain script, not a module, so that the app can load it as it is.
(function (root) {
  const MAX_TASKS = 3;
  const MAX_CHARS = 30;
  // Indentation, then perhaps a bullet or number, then perhaps a checkbox: none of it counts towards a task's length
  const MARKER = /^[ \t]*(?:(?:[-*•]|\d{1,3}[.)]) )?(?:\[[ xX]\](?: |$))?/;
  const LONGEST_PASTE = 500;  // characters of one insert that are tried; far more than a Focus holds

  /** The length of each task in `text`: a line with something left after its marker, counted in characters (an accented letter or an emoji is 1). */
  function taskLengths(text) {
    const found = [];
    for (const line of text.split('\n')) {
      const rest = line.replace(MARKER, '');
      if (rest.trim()) found.push(Array.from(rest.normalize('NFC')).length);
    }
    return found;
  }

  /** True when `after` breaks no limit more than `before` already did: longer text from elsewhere may only be shortened or ticked. */
  function allowed(before, after, limits) {
    const { tasks = MAX_TASKS, chars = MAX_CHARS } = limits || {};
    const was = taskLengths(before), now = taskLengths(after);
    if (now.length > Math.max(tasks, was.length)) return false;
    const tooLong = list => list.filter(n => n > chars).sort((a, b) => b - a);
    const old = tooLong(was);
    return tooLong(now).every((n, i) => i < old.length && n <= old[i]);
  }

  /**
   * What an edit from `before` to `after` (caret now at `caret`) may leave behind: {text, caret}.
   * Typing past a limit is undone, and a paste is cut where the limit is reached.
   */
  function limit(before, after, caret, limits) {
    if (allowed(before, after, limits)) return { text: after, caret };
    // What was typed or pasted ends at the caret, so the text after the caret was there before
    let tail = after.length - caret;
    if (!before.endsWith(after.slice(caret))) {
      tail = 0;
      while (tail < Math.min(before.length, after.length) && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    }
    let head = 0;
    const most = Math.min(before.length, after.length) - tail;
    while (head < most && before[head] === after[head]) head++;
    const inserted = Array.from(after.slice(head, after.length - tail));  // by character, so an emoji is never cut in half
    for (let n = Math.min(inserted.length, LONGEST_PASTE); n >= 0; n--) {
      const part = inserted.slice(0, n).join('');
      const text = before.slice(0, head) + part + before.slice(before.length - tail);
      if (allowed(before, text, limits)) return { text, caret: head + part.length };
    }
    return { text: before, caret: before.length - tail };  // e.g. Backspace that would join two lines into one too long
  }

  const api = { taskLengths, allowed, limit, MAX_TASKS, MAX_CHARS };
  root.FocusRules = api;
})(globalThis);
