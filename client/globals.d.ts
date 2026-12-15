// What public/list.js and public/focus.js set. They are plain scripts, loaded before the bundles.

/** Replace `text[from:to]` with `insert`. */
type ListEdit = { from: number; to: number; insert: string };

declare var NoteList: {
  /** Null for a plain newline. */
  enterAction(text: string, pos: number): ListEdit | null;
  /** Null when the key keeps its normal job; `unchanged` when it does nothing. */
  indentAction(
    text: string,
    selStart: number,
    selEnd: number,
    outdent: boolean,
  ): null | { unchanged: true } | (ListEdit & { selStart: number; selEnd: number });
  /** Where the "[" of each checkbox is. */
  boxes(text: string): number[];
  /** The tick or untick of the box on the line at `pos`; null when it has none. */
  toggleAction(text: string, pos: number): ListEdit | null;
};

/** How many tasks a Focus holds, and how many characters each. */
type FocusLimits = { tasks: number; chars: number };

declare var FocusRules: {
  /** The length of each task: a line with something left after its marker. */
  taskLengths(text: string): number[];
  /** True when `after` breaks no limit more than `before` already did. */
  allowed(before: string, after: string, limits?: FocusLimits): boolean;
  /** What an edit may leave: typing past a limit undone, a paste cut at it. */
  limit(before: string, after: string, caret: number, limits?: FocusLimits): { text: string; caret: number };
  MAX_TASKS: number;
  MAX_CHARS: number;
};
