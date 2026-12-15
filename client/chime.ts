// The chime for a done task (spec 9.5). It is computed here rather than shipped as a file, and
// needs no DOM until it is played.

export type Note = {
  /** Its pitch. */
  hz: number;
  /** When it is struck, in seconds from the start. */
  at: number;
  /** How long it rings: the time, in seconds, to fade to about a third. */
  ring: number;
};

/** Two rising notes, G5 then C6, short and dry: the second rings a little longer. */
export const CHIME: Note[] = [
  { hz: 783.99, at: 0, ring: 0.12 },
  { hz: 1046.5, at: 0.14, ring: 0.24 },
];

/** A wooden bar's overtones, as on a marimba: [times the pitch, loudness, share of the ring]. */
const OVERTONES: [number, number, number][] = [
  [1, 1, 1],
  [4, 0.22, 0.14],
  [9.2, 0.05, 0.06],
];

/** Quiet enough to be pleasant over other sounds. */
const PEAK = 0.45;
const ATTACK = 0.008;
const FADE = 0.05;

/** The sound, as samples from -1 to 1 at `rate` samples a second. */
export function chimeSamples(rate: number, notes: Note[] = CHIME): Float32Array<ArrayBuffer> {
  const seconds = Math.max(...notes.map((note) => note.at + note.ring * 3.5));
  const samples = new Float32Array(Math.ceil(seconds * rate));
  for (const note of notes) {
    const first = Math.round(note.at * rate);
    for (let i = first; i < samples.length; i++) {
      const t = (i - first) / rate;
      const attack = Math.min(1, t / ATTACK);
      for (const [times, level, share] of OVERTONES) {
        const fade = Math.exp(-t / (note.ring * share));
        samples[i] = samples[i]! + attack * level * fade * Math.sin(2 * Math.PI * note.hz * times * t);
      }
    }
  }
  // Down to silence, so that the end does not click.
  const fading = Math.round(FADE * rate);
  let loudest = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = samples[i]! * Math.min(1, (samples.length - 1 - i) / fading);
    loudest = Math.max(loudest, Math.abs(samples[i]!));
  }
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * (PEAK / loudest);
  return samples;
}

let context: AudioContext | undefined;
/** Chimes now sounding: the sound device is let go after the last one. */
let sounding = 0;

/**
 * Call from a click that may lead to a chime: a web view can refuse sound that no click asked
 * for, and a clock ends long after the click that started it.
 */
export function readyChime(): void {
  try {
    if (context) return;
    context = new AudioContext();
    // An idle sound device would keep the computer from sleeping.
    void context.suspend();
  } catch {
    // No sound is better than a task that cannot be ticked.
  }
}

export function chime(): void {
  try {
    const audio = (context ??= new AudioContext());
    const samples = chimeSamples(audio.sampleRate);
    const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.onended = () => {
      sounding -= 1;
      if (sounding === 0) void audio.suspend();
    };
    sounding += 1;
    void audio.resume();
    source.start();
  } catch {
    // As above.
  }
}
