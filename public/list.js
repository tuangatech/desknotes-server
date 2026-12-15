// List typing helpers: what Enter and Tab do on a list line, and where checkboxes are (spec 9.4).
// Pure functions, no DOM. The desktop app holds an unchanged copy: fix a rule here, then copy.
// A plain script, not a module, so that the app can load it as it is.
(function (root) {
  // Optional indentation, then "-", "*" or "•" (bullet) or 1-3 digits plus "." or ")" (numbered), then a space, and after that
  // perhaps a checkbox "[ ] " or "[x] ". A checkbox may also stand alone.
  // "-5 degrees", "---", "1.5 liters" and "2024. Plan" are not list lines.
  const MARKER = /^([ \t]*)(?:(?:([-*•])|(\d{1,3})([.)])) (\[[ xX]\] )?|(\[[ xX]\] ))/;
  // A checkbox that can be ticked: at the start of a line or after its marker, then a space or the end of the line.
  const BOX = /^([ \t]*(?:(?:[-*•]|\d{1,3}[.)]) )?)\[([ xX])\](?= |$)/;
  const INDENT = '  ';  // what Tab adds (two spaces)

  /** The list marker at the start of `line`, or null: {text, indent, bullet, num, delim, box}. */
  function parseMarker(line) {
    const m = MARKER.exec(line);
    if (!m) return null;
    return { text: m[0], indent: m[1], bullet: m[2] || null, num: m[3] ? Number(m[3]) : null, delim: m[4] || null, box: Boolean(m[5] || m[6]) };
  }

  /** The marker for the line after one that starts with `p` (same bullet, or the next number; a checkbox starts unticked). */
  function nextMarker(p) {
    const mark = p.bullet ? p.bullet + ' ' : p.num !== null ? (p.num + 1) + p.delim + ' ' : '';
    return p.indent + mark + (p.box ? '[ ] ' : '');
  }

  /** What Enter should do with the caret at `pos`: null (a plain newline) or {from, to, insert} meaning "replace text[from:to] with insert". */
  function enterAction(text, pos) {
    const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
    let lineEnd = text.indexOf('\n', pos);
    if (lineEnd === -1) lineEnd = text.length;
    const before = text.slice(lineStart, pos);
    const p = parseMarker(before);
    if (!p) return null;  // not a list line, or the caret is inside the marker itself
    const isEmptyItem = before.slice(p.text.length).trim() === '' && text.slice(pos, lineEnd).trim() === '';
    if (isEmptyItem) return { from: lineStart, to: lineEnd, insert: '' };  // Enter on an empty item ends the list
    return { from: pos, to: pos, insert: '\n' + nextMarker(p) };  // same indentation, same bullet or the next number
  }

  /** What Tab (outdent=false) or Shift+Tab (outdent=true) should do for the selection: null (let the browser handle the key), {unchanged: true}, or
   *  {from, to, insert, selStart, selEnd}: replace text[from:to] with insert, then select selStart..selEnd. Only acts when the first selected line is a list line. */
  function indentAction(text, selStart, selEnd, outdent) {
    const blockStart = text.lastIndexOf('\n', selStart - 1) + 1;
    let firstEnd = text.indexOf('\n', blockStart);
    if (firstEnd === -1) firstEnd = text.length;
    if (!parseMarker(text.slice(blockStart, firstEnd))) return null;
    // A selection that ends right after a line break does not include the next line
    const effEnd = selEnd > selStart && text[selEnd - 1] === '\n' ? selEnd - 1 : selEnd;
    let blockEnd = text.indexOf('\n', effEnd);
    if (blockEnd === -1) blockEnd = text.length;
    const old = text.slice(blockStart, blockEnd);
    let firstDelta = null, total = 0;
    const lines = old.split('\n').map((line) => {
      let delta = 0;
      if (line.trim() !== '') {
        if (outdent) {
          const m = /^(\t| {1,2})/.exec(line);
          if (m) { line = line.slice(m[0].length); delta = -m[0].length; }
        } else {
          line = INDENT + line;
          delta = INDENT.length;
        }
      }
      if (firstDelta === null) firstDelta = delta;
      total += delta;
      return line;
    });
    const insert = lines.join('\n');
    if (insert === old) return { unchanged: true };
    const newStart = Math.max(blockStart, selStart + firstDelta);
    return { from: blockStart, to: blockEnd, insert, selStart: newStart, selEnd: Math.max(newStart, selEnd + total) };
  }

  /** Where the "[" of each checkbox is in `text`. */
  function boxes(text) {
    const found = [];
    let start = 0;
    for (const line of text.split('\n')) {
      const m = BOX.exec(line);
      if (m) found.push(start + m[1].length);
      start += line.length + 1;
    }
    return found;
  }

  /** What ticking the checkbox on the line at `pos` does: null (the line has none) or {from, to, insert} for the character between the brackets. */
  function toggleAction(text, pos) {
    const lineStart = pos > 0 ? text.lastIndexOf('\n', pos - 1) + 1 : 0;
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    const m = BOX.exec(text.slice(lineStart, lineEnd));
    if (!m) return null;
    const at = lineStart + m[1].length + 1;
    return { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' };
  }

  const api = { enterAction, indentAction, boxes, toggleAction };
  root.NoteList = api;
})(globalThis);
