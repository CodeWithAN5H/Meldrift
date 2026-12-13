import { useEffect, useRef, useState } from 'react';
import { MeldriftMark } from '@/icons/MeldriftMark';
import { playBootIntro } from '@/lib/audio/uiSounds';
import './boot.css';

/* The start-up intro. It is a fixed-length gesture, not a progress meter: the
   shards come together, the word settles, one light pass crosses the rule, and
   the overlay fades into the app. If the app needs longer, the mark holds with a
   slow breath until the workspace is ready. */

type Phase = 'run' | 'hold' | 'exit';

const RUN_MS = 1900;
const REDUCED_RUN_MS = 450;
const EXIT_MS = 480;

export function BootIntro({ ready }: { ready: boolean }) {
  const [phase, setPhase] = useState<Phase>('run');
  const [gone, setGone] = useState(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [reduced] = useState(prefersReduced);

  // The saved theme is not applied until the workspace loads, so read it here
  // to avoid a dark flash for anyone who chose the light interface.
  const [theme] = useState<'dark' | 'light'>(storedTheme);

  // The intro music waits for the saved settings: the desktop app keeps them in
  // its own database, so local storage is not the source of truth. It starts
  // only while the gesture is still running, so it never lands out of time.
  const startedAt = useRef(Date.now());
  const played = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    if (!ready || played.current) return;
    played.current = true;
    if (phaseRef.current !== 'run' || Date.now() - startedAt.current > 600) return;
    playBootIntro();
  }, [ready]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setPhase(readyRef.current ? 'exit' : 'hold'),
      reduced ? REDUCED_RUN_MS : RUN_MS,
    );
    return () => window.clearTimeout(timer);
  }, [reduced]);

  useEffect(() => {
    if (phase === 'hold' && ready) setPhase('exit');
  }, [phase, ready]);

  useEffect(() => {
    if (phase !== 'exit') return;
    const timer = window.setTimeout(() => setGone(true), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (gone) return null;

  return (
    <div
      className="md-boot"
      data-phase={phase}
      data-theme={theme}
      role="status"
      aria-live="polite"
      aria-label="Starting Meldrift"
    >
      <div className="md-boot__inner">
        <span className="md-boot__mark">
          <MeldriftMark size={54} />
        </span>
        <p className="md-boot__word">Meldrift</p>
        <span className="md-boot__sweep" aria-hidden="true" />
      </div>
    </div>
  );
}

function prefersReduced(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.motion === 'reduced') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function storedTheme(): 'dark' | 'light' {
  try {
    const raw = window.localStorage.getItem('meldrift.workspace.v1');
    const saved = raw ? (JSON.parse(raw) as { settings?: { theme?: string } }) : null;
    return saved?.settings?.theme === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}
