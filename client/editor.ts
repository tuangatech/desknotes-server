// The typing box of a Note: CodeMirror, which gives the first line the size of a heading while the
// note stays one plain text (design 4.7). The list rules of public/list.js run on Enter and Tab,
// and a click or tap on a box ticks it without moving the cursor or opening the keyboard.

import { history, historyKeymap, insertNewline, standardKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, type StateCommand, Transaction } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder } from "@codemirror/view";
import { changeBetween } from "./text";

/** Text put there by the page: it was not typed. */
const fromPage = Annotation.define<boolean>();

/** The first line. It starts at 0 whatever the text, so the mark never has to move. */
const heading = EditorView.decorations.of(Decoration.set([Decoration.line({ class: "cm-heading" }).range(0)]));

/** A box is the three characters "[ ]" or "[x]". */
const BOX_LENGTH = 3;
/** A press that moves further than this is a selection or a scroll, not a click. */
const CLICK_SLOP = 6;

const boxMark = Decoration.mark({ class: "cm-box" });
/** Each box is tinted, to show that it can be tapped. */
const boxMarks = EditorView.decorations.compute(["doc"], (state) =>
  Decoration.set(
    NoteList.boxes(state.doc.toString()).map((at) => boxMark.range(at, at + BOX_LENGTH)),
    true,
  ),
);

/** Enter: the list rules on a list line, else a plain line break. */
const enter: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { from, to } = state.selection.main;
  const edit = from === to ? NoteList.enterAction(state.doc.toString(), from) : null;
  if (!edit) return insertNewline({ state, dispatch });
  dispatch(
    state.update({
      changes: edit,
      selection: { anchor: edit.from + edit.insert.length },
      userEvent: "input",
      scrollIntoView: true,
    }),
  );
  return true;
};

const lineBreak: StateCommand = (target) => !target.state.readOnly && insertNewline(target);

/** Tab and Shift+Tab indent a list line. Elsewhere the key moves the focus, so it is never trapped. */
const indent =
  (outdent: boolean): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const { from, to } = state.selection.main;
    const edit = NoteList.indentAction(state.doc.toString(), from, to, outdent);
    if (!edit) return false;
    if ("unchanged" in edit) return true;
    dispatch(
      state.update({
        changes: edit,
        selection: { anchor: edit.selStart, head: edit.selEnd },
        userEvent: "input",
      }),
    );
    return true;
  };

/** Ticks or unticks the box on the line at `pos`, if it has one. The cursor stays put. */
function tickAt({ state, dispatch }: Parameters<StateCommand>[0], pos: number): boolean {
  if (state.readOnly) return false;
  const edit = NoteList.toggleAction(state.doc.toString(), pos);
  if (!edit) return false;
  dispatch(state.update({ changes: edit, userEvent: "input" }));
  return true;
}

export interface NoteEditor {
  value: string;
  readOnly: boolean;
  /** True while an input method is composing a character. */
  readonly composing: boolean;
  focus(): void;
}

export function noteEditor(host: HTMLElement, styleNonce: string, onInput: () => void): NoteEditor {
  const access = new Compartment();
  const locked = (on: boolean) => [EditorState.readOnly.of(on), EditorView.editable.of(!on)];

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      extensions: [
        // The page allows no style element but one with this number.
        EditorView.cspNonce.of(styleNonce),
        history(),
        keymap.of([
          { key: "Enter", run: enter, shift: lineBreak },
          { key: "Mod-Enter", run: (target) => tickAt(target, target.state.selection.main.from) },
          { key: "Tab", run: indent(false), shift: indent(true) },
          ...historyKeymap,
          ...standardKeymap,
        ]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          "aria-label": "Note",
          autocapitalize: "sentences",
          spellcheck: "true",
        }),
        placeholder("Write something"),
        heading,
        boxMarks,
        access.of(locked(false)),
        EditorView.updateListener.of((update) => {
          if (update.transactions.some((tr) => tr.docChanged && !tr.annotation(fromPage))) onInput();
        }),
      ],
    }),
  });

  const text = () => view.state.doc.toString();

  /** The position of the box at this point of the screen, or null. */
  function boxAt(x: number, y: number): number | null {
    if (view.state.readOnly) return null;
    const found = NoteList.boxes(text()).find((at) => {
      const first = view.coordsAtPos(at, 1);
      const last = view.coordsAtPos(at + BOX_LENGTH, -1);
      return first && last && y >= first.top && y < last.bottom && x >= first.left && x < last.right;
    });
    return found ?? null;
  }

  // Captured, so that they come before the editor's own handling, which leaves alone what was used.
  let press: { at: number; x: number; y: number } | null = null;
  const down = (x: number, y: number) => {
    const at = boxAt(x, y);
    press = at === null ? null : { at, x, y };
  };
  const up = (event: Event, x: number, y: number) => {
    const pressed = press;
    press = null;
    if (!pressed || Math.hypot(x - pressed.x, y - pressed.y) > CLICK_SLOP) return;
    event.preventDefault();
    tickAt(view, pressed.at);
  };

  const content = view.contentDOM;
  content.addEventListener(
    "mousedown",
    (event) => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return;
      down(event.clientX, event.clientY);
      if (press) event.preventDefault();
    },
    true,
  );
  content.addEventListener("mouseup", (event) => up(event, event.clientX, event.clientY), true);
  content.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.touches[0];
      if (touch && event.touches.length === 1) down(touch.clientX, touch.clientY);
    },
    { capture: true, passive: true },
  );
  content.addEventListener(
    "touchend",
    (event) => {
      const touch = event.changedTouches[0];
      // Preventing it also stops the mouse events that would follow, and the keyboard.
      if (touch) up(event, touch.clientX, touch.clientY);
    },
    true,
  );
  content.addEventListener("mousemove", (event) => {
    content.style.cursor = boxAt(event.clientX, event.clientY) === null ? "" : "pointer";
  });

  return {
    get value(): string {
      return text();
    },
    set value(next: string) {
      const old = text();
      if (next === old) return;
      // Only what differs is replaced, so the cursor and undo are not thrown about.
      view.dispatch({
        changes: changeBetween(old, next),
        annotations: [fromPage.of(true), Transaction.addToHistory.of(false)],
      });
    },
    get readOnly(): boolean {
      return view.state.readOnly;
    },
    set readOnly(on: boolean) {
      if (on !== view.state.readOnly) view.dispatch({ effects: access.reconfigure(locked(on)) });
    },
    get composing(): boolean {
      return view.composing;
    },
    focus(): void {
      view.focus();
    },
  };
}
