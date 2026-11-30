/**
 * Haptics and sound (CLAUDE.md › UI › Haptics). `navigator.vibrate` exists on Android only, and audio plays only
 * after a tap has unlocked it, so every call here is a quiet no-op where it can't work.
 */

function vibrate(pattern: number | number[]): void {
  if ('vibrate' in navigator) navigator.vibrate(pattern);
}

export const haptics = {
  /** A selection: a chip, a variant, a quantity. */
  tick: () => {
    vibrate(8);
  },
  /** A payment, a ready order, a handover. */
  success: () => {
    vibrate([14, 70, 22]);
  },
  /** Sold out, a conflict. */
  warning: () => {
    vibrate([30, 50, 30]);
  },
  /** Something failed. */
  error: () => {
    vibrate([60, 40, 60, 40, 60]);
  },
};

let context: AudioContext | undefined;

/** Unlocks audio. Call it from a tap ("Activa el so"): browsers start audio only from a user gesture. */
export async function unlockAudio(): Promise<boolean> {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') await context.resume();
    // A silent blip finishes the unlock on iOS.
    const buffer = context.createBuffer(1, 1, 22_050);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    return context.state === 'running';
  } catch {
    return false;
  }
}

export function audioUnlocked(): boolean {
  return context?.state === 'running';
}

/** The "it's ready" chime: three rising notes, made on the spot (no audio file to download). */
export function chime(volume = 0.18): void {
  if (context?.state !== 'running') return;
  const start = context.currentTime;
  [659.25, 987.77, 1318.51].forEach((frequency, i) => {
    if (context === undefined) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const t = start + i * 0.14;
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(t);
    oscillator.stop(t + 0.75);
  });
}

let wakeLock: WakeLockSentinel | undefined;
let wantAwake = false;

async function requestWakeLock(): Promise<boolean> {
  if (!('wakeLock' in navigator)) return false;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    return true;
  } catch {
    return false;
  }
}

/**
 * Keeps the screen on while the customer waits (Screen Wake Lock API). The lock drops whenever the page is hidden, so
 * it's taken again when the page comes back.
 */
export async function keepScreenOn(on: boolean): Promise<boolean> {
  wantAwake = on;
  if (!on) {
    await wakeLock?.release();
    wakeLock = undefined;
    return true;
  }
  return requestWakeLock();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (wantAwake && document.visibilityState === 'visible' && (wakeLock === undefined || wakeLock.released)) {
      void requestWakeLock();
    }
  });
}
