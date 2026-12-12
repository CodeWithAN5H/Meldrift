/* ==========================================================================
   UI sound engine (Obsidian Pulse)
   Zero-dependency Web Audio synthesiser: short filtered transients, no audio
   files. Every sound plays through its own AudioContext, so nothing is ever
   routed through WebRTC voice or system-audio capture.
   ========================================================================== */

import { useWorkspace } from '@/state/workspace';

export type UiSoundEvent =
  | 'nav'
  | 'click'
  | 'modalOpen'
  | 'modalClose'
  | 'messageSent'
  | 'messageReceived'
  | 'voiceJoin'
  | 'voiceLeave'
  | 'micMute'
  | 'micUnmute'
  | 'deafen'
  | 'undeafen'
  | 'streamStart'
  | 'streamStop'
  | 'controlRequest'
  | 'controlGranted'
  | 'controlRevoked'
  | 'emergencyStop'
  | 'inviteReceived'
  | 'toastSuccess'
  | 'toastError';

/** Critical cues must be heard even in Do Not Disturb. */
const CRITICAL: ReadonlySet<UiSoundEvent> = new Set<UiSoundEvent>([
  'emergencyStop',
  'micMute',
  'micUnmute',
  'voiceJoin',
  'voiceLeave',
  'streamStart',
  'streamStop',
  'controlGranted',
  'controlRevoked',
]);

const COOLDOWN_MS = 40;

interface Voice {
  freq: number;
  /** Seconds after start. */
  at: number;
  /** Seconds. */
  dur: number;
  type: OscillatorType;
  gain: number;
  /** Optional glide target. */
  to?: number;
}

interface Recipe {
  voices: Voice[];
  /** Low-pass cutoff in Hz, keeps transient edges soft. */
  cutoff: number;
}

const RECIPES: Record<UiSoundEvent, Recipe> = {
  nav: {
    cutoff: 3200,
    voices: [{ freq: 520, at: 0, dur: 0.05, type: 'sine', gain: 0.14, to: 640 }],
  },
  click: {
    cutoff: 3600,
    voices: [{ freq: 660, at: 0, dur: 0.035, type: 'triangle', gain: 0.12, to: 560 }],
  },
  modalOpen: {
    cutoff: 4200,
    voices: [
      { freq: 420, at: 0, dur: 0.08, type: 'sine', gain: 0.16, to: 700 },
      { freq: 840, at: 0.03, dur: 0.07, type: 'sine', gain: 0.07 },
    ],
  },
  modalClose: {
    cutoff: 4200,
    voices: [
      { freq: 620, at: 0, dur: 0.08, type: 'sine', gain: 0.14, to: 380 },
      { freq: 310, at: 0.03, dur: 0.06, type: 'sine', gain: 0.06 },
    ],
  },
  messageSent: {
    cutoff: 5000,
    voices: [
      { freq: 880, at: 0, dur: 0.05, type: 'triangle', gain: 0.16 },
      { freq: 1170, at: 0.055, dur: 0.06, type: 'triangle', gain: 0.11 },
    ],
  },
  messageReceived: {
    cutoff: 3600,
    voices: [
      { freq: 740, at: 0, dur: 0.08, type: 'sine', gain: 0.18 },
      { freq: 990, at: 0.06, dur: 0.1, type: 'sine', gain: 0.09 },
    ],
  },
  voiceJoin: {
    cutoff: 5200,
    voices: [
      { freq: 523.25, at: 0, dur: 0.11, type: 'sine', gain: 0.2 },
      { freq: 783.99, at: 0.1, dur: 0.16, type: 'sine', gain: 0.16 },
    ],
  },
  voiceLeave: {
    cutoff: 5200,
    voices: [
      { freq: 783.99, at: 0, dur: 0.1, type: 'sine', gain: 0.18 },
      { freq: 523.25, at: 0.09, dur: 0.16, type: 'sine', gain: 0.14 },
    ],
  },
  micMute: {
    cutoff: 2200,
    voices: [{ freq: 540, at: 0, dur: 0.06, type: 'triangle', gain: 0.18, to: 340 }],
  },
  micUnmute: {
    cutoff: 2600,
    voices: [{ freq: 430, at: 0, dur: 0.06, type: 'triangle', gain: 0.18, to: 680 }],
  },
  deafen: {
    cutoff: 900,
    voices: [{ freq: 300, at: 0, dur: 0.1, type: 'sine', gain: 0.2, to: 130 }],
  },
  undeafen: {
    cutoff: 3400,
    voices: [
      { freq: 520, at: 0, dur: 0.07, type: 'sine', gain: 0.16 },
      { freq: 700, at: 0.06, dur: 0.1, type: 'sine', gain: 0.12 },
    ],
  },
  streamStart: {
    cutoff: 4200,
    voices: [
      { freq: 330, at: 0, dur: 0.14, type: 'sine', gain: 0.14 },
      { freq: 415, at: 0.05, dur: 0.14, type: 'sine', gain: 0.11 },
      { freq: 494, at: 0.1, dur: 0.2, type: 'sine', gain: 0.12 },
    ],
  },
  streamStop: {
    cutoff: 3000,
    voices: [
      { freq: 494, at: 0, dur: 0.12, type: 'sine', gain: 0.12 },
      { freq: 330, at: 0.09, dur: 0.22, type: 'sine', gain: 0.12 },
    ],
  },
  controlRequest: {
    cutoff: 4400,
    voices: [
      { freq: 622, at: 0, dur: 0.09, type: 'triangle', gain: 0.18 },
      { freq: 932, at: 0.11, dur: 0.12, type: 'triangle', gain: 0.15 },
    ],
  },
  controlGranted: {
    cutoff: 5000,
    voices: [
      { freq: 523.25, at: 0, dur: 0.1, type: 'sine', gain: 0.16 },
      { freq: 659.25, at: 0.08, dur: 0.1, type: 'sine', gain: 0.14 },
      { freq: 783.99, at: 0.16, dur: 0.18, type: 'sine', gain: 0.13 },
    ],
  },
  controlRevoked: {
    cutoff: 4000,
    voices: [
      { freq: 659.25, at: 0, dur: 0.1, type: 'sine', gain: 0.14 },
      { freq: 523.25, at: 0.09, dur: 0.18, type: 'sine', gain: 0.12 },
    ],
  },
  emergencyStop: {
    cutoff: 7000,
    voices: [
      { freq: 1046.5, at: 0, dur: 0.09, type: 'square', gain: 0.1 },
      { freq: 880, at: 0.1, dur: 0.09, type: 'square', gain: 0.1 },
      { freq: 1046.5, at: 0.2, dur: 0.14, type: 'square', gain: 0.09 },
    ],
  },
  inviteReceived: {
    cutoff: 4800,
    voices: [
      { freq: 698.46, at: 0, dur: 0.09, type: 'sine', gain: 0.16 },
      { freq: 1046.5, at: 0.09, dur: 0.14, type: 'sine', gain: 0.12 },
    ],
  },
  toastSuccess: {
    cutoff: 5000,
    voices: [
      { freq: 659.25, at: 0, dur: 0.08, type: 'sine', gain: 0.15 },
      { freq: 987.77, at: 0.07, dur: 0.12, type: 'sine', gain: 0.12 },
    ],
  },
  toastError: {
    cutoff: 2200,
    voices: [
      { freq: 330, at: 0, dur: 0.1, type: 'triangle', gain: 0.18 },
      { freq: 233, at: 0.09, dur: 0.16, type: 'triangle', gain: 0.15 },
    ],
  },
};

let context: AudioContext | null = null;
const lastPlayed = new Map<UiSoundEvent, number>();

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (context) return context;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    context = null;
  }
  return context;
}

/** Call from a user gesture so the first cue is not blocked by autoplay rules. */
export function unlockUiSounds(): void {
  const ctx = audioContext();
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
}

/** Plays one UI cue, honouring the user's setting, DND and a short cooldown. */
export function playUiSound(event: UiSoundEvent): void {
  if (typeof window === 'undefined') return;
  const settings = useWorkspace.getState().settings;
  if (!settings.uiSounds) return;
  if (settings.dnd && !CRITICAL.has(event)) return;

  const now = Date.now();
  const last = lastPlayed.get(event) ?? 0;
  if (now - last < COOLDOWN_MS) return;
  lastPlayed.set(event, now);

  const ctx = audioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);

  const recipe = RECIPES[event];
  // The setting is stored as a whole percentage (0-100); the graph wants 0-1.
  const volume = Math.min(1, Math.max(0, settings.uiSoundVolume / 100));
  if (volume <= 0.001) return;

  const start = ctx.currentTime + 0.005;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = recipe.cutoff;
  lowpass.Q.value = 0.6;

  const master = ctx.createGain();
  master.gain.value = volume * 0.85;
  lowpass.connect(master);
  master.connect(ctx.destination);

  for (const voice of recipe.voices) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = start + voice.at;
    const t1 = t0 + voice.dur;

    osc.type = voice.type;
    osc.frequency.setValueAtTime(voice.freq, t0);
    if (voice.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, voice.to), t1);
    }

    // Soft transient: quick attack, exponential decay to silence.
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(voice.gain, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t1);

    osc.connect(gain);
    gain.connect(lowpass);
    osc.start(t0);
    osc.stop(t1 + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  window.setTimeout(
    () => {
      lowpass.disconnect();
      master.disconnect();
    },
    (Math.max(...recipe.voices.map((voice) => voice.at + voice.dur)) + 0.15) * 1000,
  );
}
