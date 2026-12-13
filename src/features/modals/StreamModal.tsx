import { useState } from 'react';
import { Monitor, MonitorUp, Square, TriangleAlert } from 'lucide-react';
import type { StreamMode, StreamPreset } from '@shared/protocol';
import { Button, Field, Modal, Switch } from '@/components/ui';
import {
  STREAM_PRESET_ORDER,
  STREAM_PRESET_SPECS,
  modeLabel,
  systemAudioSupport,
} from '@/lib/stream/model';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { useWorkspace } from '@/state/workspace';

/**
 * Host setup. The Start button is the user gesture that opens WebView2's
 * screen/window picker; cancelling it leaves an existing stream untouched.
 */
export function StreamModal({
  roomId,
  initialMode,
  onClose,
}: {
  roomId: string;
  initialMode?: StreamMode;
  onClose: () => void;
}) {
  const hosting = useStreamRoom((state) => state.hosting);
  const activeMode = useStreamRoom((state) => state.mode);
  const activePreset = useStreamRoom((state) => state.preset);
  const startHosting = useStreamRoom((state) => state.startHosting);
  const switchSource = useStreamRoom((state) => state.switchSource);
  const error = useStreamRoom((state) => state.error);

  const shareSystemAudio = useWorkspace((state) => state.settings.shareSystemAudio);
  const updateSettings = useWorkspace((state) => state.updateSettings);

  const [mode, setMode] = useState<StreamMode>(
    hosting ? activeMode : (initialMode ?? 'window'),
  );
  const [preset, setPreset] = useState<StreamPreset>(hosting ? activePreset : 'auto');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    if (hosting) {
      // A different capture source means a different consent boundary.
      useControlRoom.getState().revoke('The host changed the shared window.');
    }
    const ok = hosting
      ? await switchSource({ roomId, mode, preset })
      : await startHosting({ roomId, mode, preset });
    setBusy(false);
    if (ok) {
      onClose();
      return;
    }
    // A cancelled picker is not an error: close in one click, like Cancel.
    if (!useStreamRoom.getState().error) onClose();
  };

  return (
    <Modal
      title={hosting ? 'Change capture source' : 'Share your screen'}
      subtitle={
        hosting
          ? 'Pick another window or display. The current stream keeps running until the new source is chosen.'
          : mode === 'desktop'
            ? 'Your main display starts sharing as soon as you press Start streaming.'
            : 'Windows will list your open windows. Only the window you pick is captured.'
      }
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            {busy
              ? mode === 'desktop'
                ? 'Starting…'
                : 'Opening picker…'
              : hosting
                ? 'Switch source'
                : 'Start streaming'}
          </Button>
        </>
      }
    >
      <Field label="What to share">
        <div className="md-segment">
          <button
            type="button"
            className="md-segment__item"
            data-active={mode === 'window'}
            onClick={() => setMode('window')}
          >
            <MonitorUp size={15} />
            {modeLabel('window')}
          </button>
          <button
            type="button"
            className="md-segment__item"
            data-active={mode === 'desktop'}
            onClick={() => setMode('desktop')}
          >
            <Monitor size={15} />
            {modeLabel('desktop')}
          </button>
        </div>
      </Field>

      {mode === 'window' ? (
        <p className="md-hint">
          The picker lists real window titles. Choose the game window you want the
          room to see; other windows and the desktop are not captured.
        </p>
      ) : (
        <p className="md-note md-note--warn">
          <TriangleAlert size={13} />
          The entire selected display will be visible, including notifications and
          anything else on that screen. Use window capture if you want to keep the
          rest of the desktop private.
        </p>
      )}

      <Field
        label="System audio"
        hint={
          systemAudioSupport(mode) === 'display-only'
            ? shareSystemAudio
              ? 'The default output device is captured as loopback audio. Microphone stays on the voice connection, so nothing is doubled.'
              : 'Viewers will see the screen without game sound.'
            : 'Chromium only exposes system audio for display capture. Share the entire display to send game sound.'
        }
      >
        <Switch
          checked={shareSystemAudio}
          onChange={(checked) => void updateSettings({ shareSystemAudio: checked })}
          label="Share system audio"
          disabled={systemAudioSupport(mode) !== 'display-only'}
        />
      </Field>

      <Field label="Quality preset" hint={STREAM_PRESET_SPECS[preset].summary}>
        <select
          className="md-select"
          value={preset}
          onChange={(event) => setPreset(event.target.value as StreamPreset)}
        >
          {STREAM_PRESET_ORDER.map((item) => (
            <option key={item} value={item}>
              {STREAM_PRESET_SPECS[item].label}
            </option>
          ))}
        </select>
      </Field>

      <div className="md-note">
        <Square size={12} />
        Up to 2 viewers per stream. Each viewer receives its own video stream, so
        your upload grows with the number of people watching. Voice stays
        connected while you stream.
      </div>

      {error ? <p className="md-note md-note--error">{error}</p> : null}
    </Modal>
  );
}
