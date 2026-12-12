import { beforeEach, describe, expect, it, vi } from 'vitest';

/* A fake Web Audio graph. It records every scheduled value, so the numbers the
   engine asks for (pitch, envelope, master gain) can be checked without ears. */

interface Call {
  method: 'set' | 'ramp';
  value: number;
  time: number;
}

class FakeParam {
  value = 0;
  calls: Call[] = [];
  setValueAtTime(value: number, time: number) {
    this.calls.push({ method: 'set', value, time });
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.calls.push({ method: 'ramp', value, time });
    return this;
  }
}

class FakeNode {
  connected: unknown[] = [];
  connect(node: unknown) {
    this.connected.push(node);
    return node;
  }
  disconnect() {
    this.connected = [];
  }
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  startedAt = -1;
  stoppedAt = -1;
  onended: (() => void) | null = null;
  start(time: number) {
    this.startedAt = time;
  }
  stop(time: number) {
    this.stoppedAt = time;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = { value: 0 };
  Q = { value: 0 };
}

class FakeContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  resumed = 0;
  createOscillator() {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }
  createGain() {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }
  createBiquadFilter() {
    const node = new FakeFilter();
    this.filters.push(node);
    return node;
  }
  resume() {
    this.resumed += 1;
    return Promise.resolve();
  }
}

const contexts: FakeContext[] = [];
let clock = 1_000;

function installWindow() {
  const fakeWindow = {
    AudioContext: function AudioContext(this: unknown) {
      const context = new FakeContext();
      contexts.push(context);
      return context;
    },
    setTimeout: (fn: () => void) => {
      void fn;
      return 0;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
}

async function freshEngine() {
  // The engine caches its AudioContext, so each test needs a fresh module.
  vi.resetModules();
  return import('../src/lib/audio/uiSounds');
}

async function setSettings(patch: Record<string, unknown>) {
  const { useWorkspace } = await import('../src/state/workspace');
  useWorkspace.setState((state) => ({ settings: { ...state.settings, ...patch } }));
}

describe('UI sound engine', () => {
  beforeEach(() => {
    contexts.length = 0;
    clock = 1_000;
    installWindow();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
  });

  it('plays one short sine glide for navigation', async () => {
    clock += 100;
    const engine = await freshEngine();
    await setSettings({ uiSounds: true, dnd: false, uiSoundVolume: 35 });
    engine.playUiSound('nav');

    expect(contexts).toHaveLength(1);
    const [osc] = contexts[0].oscillators;
    expect(osc.type).toBe('sine');
    expect(osc.frequency.calls[0]).toEqual({ method: 'set', value: 520, time: expect.any(Number) });
    expect(osc.frequency.calls[1]).toMatchObject({ method: 'ramp', value: 640 });
    const [, , envelope] = osc.frequency.calls; // silence: only two calls
    expect(envelope).toBeUndefined();
    // Attack to the recipe gain, then decay to near silence 50 ms later.
    const voiceGain = contexts[0].gains[1];
    expect(voiceGain.gain.calls.map((call) => call.value)).toEqual([0.0001, 0.14, 0.0001]);
    expect(osc.stoppedAt - osc.startedAt).toBeCloseTo(0.07, 5);
  });

  it('turns the saved percentage into the real output level', async () => {
    const engine = await freshEngine();

    // Each cue creates a fresh master gain, so read the one it just made.
    const masterOf = (play: () => void) => {
      const before = contexts[0]?.gains.length ?? 0;
      play();
      return contexts[0].gains[before].gain.value;
    };

    await setSettings({ uiSounds: true, dnd: false, uiSoundVolume: 35 });
    clock += 100;
    expect(masterOf(() => engine.playUiSound('nav'))).toBeCloseTo(0.2975, 4);

    await setSettings({ uiSoundVolume: 100 });
    clock += 100;
    expect(masterOf(() => engine.playUiSound('click'))).toBeCloseTo(0.85, 4);

    await setSettings({ uiSoundVolume: 50 });
    clock += 100;
    expect(masterOf(() => engine.playUiSound('modalOpen'))).toBeCloseTo(0.425, 4);
  });

  it('stays silent at zero volume and when sounds are off', async () => {
    const engine = await freshEngine();

    await setSettings({ uiSounds: true, dnd: false, uiSoundVolume: 0 });
    engine.playUiSound('nav');
    expect(contexts[0].oscillators).toHaveLength(0);

    await setSettings({ uiSounds: false, uiSoundVolume: 60 });
    engine.playUiSound('nav');
    expect(contexts[0].oscillators).toHaveLength(0);
  });

  it('mutes non-critical cues in Do Not Disturb but keeps the critical ones', async () => {
    const engine = await freshEngine();
    await setSettings({ uiSounds: true, dnd: true, uiSoundVolume: 60 });

    clock += 100;
    engine.playUiSound('nav');
    engine.playUiSound('toastSuccess');
    // Muted cues stop before any audio object exists at all.
    expect(contexts).toHaveLength(0);

    clock += 100;
    engine.playUiSound('micMute');
    expect(contexts).toHaveLength(1);
    expect(contexts[0].oscillators).toHaveLength(1);
  });

  it('rate-limits one cue instead of stacking it', async () => {
    const engine = await freshEngine();
    await setSettings({ uiSounds: true, dnd: false, uiSoundVolume: 60 });

    engine.playUiSound('nav');
    clock += 10;
    engine.playUiSound('nav');
    expect(contexts[0].oscillators).toHaveLength(1);

    clock += 100;
    engine.playUiSound('nav');
    expect(contexts[0].oscillators).toHaveLength(2);
  });

  it('gives the emergency stop its three square beeps', async () => {
    const engine = await freshEngine();
    await setSettings({ uiSounds: true, dnd: true, uiSoundVolume: 80 });
    engine.playUiSound('emergencyStop');

    const oscillators = contexts[0].oscillators;
    expect(oscillators).toHaveLength(3);
    expect(oscillators.every((osc) => osc.type === 'square')).toBe(true);
    expect(oscillators.map((osc) => osc.frequency.calls[0].value)).toEqual([1046.5, 880, 1046.5]);
  });
});
