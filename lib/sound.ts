/**
 * Audio feedback synthesized via the Web Audio API (no external audio files).
 * Uses `globalThis` instead of `window` so tests can stub `AudioContext` and
 * `localStorage` without jsdom.
 */

type ToneSpec = {
  frequency: number;
  duration: number; // seconds
  type: OscillatorType;
  peakGain: number;
};

// Two ascending notes in sequence.
const CORRECT_TONES: ToneSpec[] = [
  { frequency: 660, duration: 0.08, type: "sine", peakGain: 0.22 },
  { frequency: 880, duration: 0.08, type: "sine", peakGain: 0.22 },
];
const WRONG_TONES: ToneSpec[] = [
  { frequency: 160, duration: 0.18, type: "square", peakGain: 0.25 },
];
// Softer than the others — neutral cue, neither reward nor penalty.
const PASS_TONES: ToneSpec[] = [
  { frequency: 440, duration: 0.06, type: "sine", peakGain: 0.12 },
];

const ATTACK_SECONDS = 0.005;
// exponentialRampToValueAtTime cannot ramp to exact 0 (RangeError); decay to a silent floor.
const RELEASE_FLOOR = 0.0001;

type GlobalWithAudio = typeof globalThis & {
  AudioContext?: new () => AudioContext;
  webkitAudioContext?: new () => AudioContext;
};

// undefined = not attempted yet, null = attempted and permanently unavailable.
let sharedContext: AudioContext | null | undefined;

function getAudioContextCtor(): (new () => AudioContext) | undefined {
  const g = globalThis as GlobalWithAudio;
  return g.AudioContext ?? g.webkitAudioContext;
}

function getContext(): AudioContext | null {
  if (sharedContext !== undefined) return sharedContext;
  try {
    const Ctor = getAudioContextCtor();
    sharedContext = Ctor ? new Ctor() : null;
  } catch {
    sharedContext = null;
  }
  return sharedContext;
}

function scheduleTone(ctx: AudioContext, spec: ToneSpec, startTime: number): void {
  const osc = ctx.createOscillator();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.frequency, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(spec.peakGain, startTime + ATTACK_SECONDS);
  gain.gain.exponentialRampToValueAtTime(RELEASE_FLOOR, startTime + spec.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + spec.duration + 0.02);
}

/**
 * Must be called synchronously inside a user gesture handler (before any await)
 * so Safari/iOS permits `AudioContext.resume()`. Safe and idempotent.
 */
export function primeAudioContext(): void {
  try {
    const ctx = getContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
  } catch {
    // Audio must never break gameplay — stay silent if unavailable.
  }
}

function playTones(specs: ToneSpec[]): void {
  if (isMuted()) return;
  try {
    const ctx = getContext();
    if (!ctx) return;
    // Safety net if primeAudioContext was not called yet.
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    let cursor = ctx.currentTime;
    for (const spec of specs) {
      scheduleTone(ctx, spec, cursor);
      cursor += spec.duration;
    }
  } catch {
    // Ignore audio errors.
  }
}

export function playCorrect(): void {
  playTones(CORRECT_TONES);
}

export function playWrong(): void {
  playTones(WRONG_TONES);
}

export function playPass(): void {
  playTones(PASS_TONES);
}

const MUTE_STORAGE_KEY = "rolla-sound-muted";

function getStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function isMuted(): boolean {
  try {
    return getStorage()?.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean): void {
  try {
    getStorage()?.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    // localStorage may be unavailable (private browsing / disabled) — ignore.
  }
}
