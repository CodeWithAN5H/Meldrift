import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { Button } from '@/components/ui';
import { isTauri } from '@/lib/ipc';
import {
  classifyUpdateError,
  downloadPercent,
  formatBytes,
  type UpdateFailure,
} from '@/lib/updater';
import { APP_VERSION, versionLabel } from '@/lib/version';

type Phase =
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'installed'
  | 'error';

/**
 * Manual, explicit update flow. Nothing is checked or installed until the
 * user presses a button, and the installer only starts after a second
 * confirmation. A failed signature is shown as a signature failure, never as
 * a transient network problem.
 */
export function UpdatePanel() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [update, setUpdate] = useState<Update | null>(null);
  const [failure, setFailure] = useState<UpdateFailure | null>(null);
  const [received, setReceived] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const updateRef = useRef<Update | null>(null);
  const desktop = isTauri();

  useEffect(() => {
    return () => {
      const current = updateRef.current;
      if (current) void current.close().catch(() => undefined);
    };
  }, []);

  const closeUpdate = () => {
    const current = updateRef.current;
    updateRef.current = null;
    setUpdate(null);
    if (current) void current.close().catch(() => undefined);
  };

  const runCheck = async () => {
    if (!desktop) {
      setFailure({
        kind: 'unavailable',
        message: 'Updates are available in the installed Windows desktop app, not in the browser preview.',
      });
      setPhase('error');
      return;
    }
    setPhase('checking');
    setFailure(null);
    setConfirmInstall(false);
    closeUpdate();
    try {
      const found = await check({ timeout: 20_000 });
      if (!found) {
        setPhase('current');
        return;
      }
      updateRef.current = found;
      setUpdate(found);
      setPhase('available');
    } catch (error) {
      setFailure(classifyUpdateError(error, navigator.onLine as boolean));
      setPhase('error');
    }
  };

  const runDownload = async () => {
    if (!update) return;
    if (!(navigator.onLine as boolean)) {
      setFailure(classifyUpdateError('offline'));
      setPhase('error');
      return;
    }
    setPhase('downloading');
    setFailure(null);
    setReceived(0);
    setTotal(null);
    try {
      await update.download((event) => {
        if (event.event === 'Started') {
          setTotal(event.data.contentLength ?? null);
        } else if (event.event === 'Progress') {
          setReceived((value) => value + event.data.chunkLength);
        }
      });
      setPhase('ready');
    } catch (error) {
      setFailure(classifyUpdateError(error, navigator.onLine as boolean));
      setPhase('error');
    }
  };

  const runInstall = async () => {
    if (!update) return;
    setConfirmInstall(false);
    setPhase('installing');
    setFailure(null);
    try {
      await update.install();
      // Windows normally exits the app before this line. If the installer
      // returns, say exactly what happened instead of claiming a restart.
      setPhase('installed');
    } catch (error) {
      setFailure(classifyUpdateError(error, navigator.onLine as boolean));
      setPhase('error');
    }
  };

  const percent = downloadPercent(received, total);
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const status = failure
    ? failure.message
    : phase === 'checking'
      ? 'Checking the signed release feed…'
      : phase === 'current'
        ? 'You have the newest published version.'
        : phase === 'downloading'
          ? percent === null
            ? `Downloading… ${formatBytes(received)}`
            : `Downloading… ${percent}% (${formatBytes(received)} of ${formatBytes(total ?? 0)})`
          : phase === 'ready'
            ? 'Downloaded and verified. Install only when you are ready.'
            : phase === 'installing'
              ? 'Starting the installer. Meldrift will close and reopen.'
              : phase === 'installed'
                ? 'Installed. Restart Meldrift to use the new version.'
                : '';

  return (
    <div className="md-update">
      <div className="md-update__head">
        <div>
          <p className="md-update__label">Current version</p>
          <p className="md-update__version">{versionLabel(APP_VERSION)}</p>
        </div>
        <Button size="sm" variant="default" onClick={() => void runCheck()} disabled={busy}>
          <RefreshCw size={13} /> {phase === 'checking' ? 'Checking…' : 'Check for updates'}
        </Button>
      </div>

      {!desktop ? (
        <p className="md-update__note">Update checks and installation run in the installed Windows app.</p>
      ) : null}

      {phase === 'available' && update ? (
        <div className="md-update__release">
          <div className="md-update__releasehead">
            <span className="md-update__badge">Version {update.version} is available</span>
            {update.date ? <span className="md-update__date">{new Date(update.date).toLocaleDateString()}</span> : null}
          </div>
          <div className="md-update__notes" aria-label="Release notes">
            <p className="md-update__noteslabel">Release notes</p>
            <p className="md-update__notestext">{update.body?.trim() || 'This release does not include notes.'}</p>
          </div>
          <Button size="sm" variant="primary" onClick={() => void runDownload()}>
            <Download size={13} /> Download update
          </Button>
        </div>
      ) : null}

      {phase === 'downloading' ? (
        <div
          className="md-update__progress"
          role="progressbar"
          aria-label="Update download progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span
            className="md-update__progressbar"
            data-indeterminate={percent === null ? 'true' : 'false'}
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
      ) : null}

      {phase === 'ready' && update ? (
        <div className="md-update__ready">
          <div>
            <p className="md-update__readytitle">Ready to install version {update.version}</p>
            <p className="md-update__note">
              Meldrift will close, run the signed installer and reopen. Save any open work first.
            </p>
          </div>
          {confirmInstall ? (
            <div className="md-update__confirm" role="alertdialog" aria-label="Confirm update installation">
              <p>Install now and restart Meldrift?</p>
              <div className="md-update__actions">
                <Button size="sm" variant="default" onClick={() => setConfirmInstall(false)}>
                  Cancel
                </Button>
                <Button size="sm" variant="primary" onClick={() => void runInstall()}>
                  Install and restart
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" variant="primary" onClick={() => setConfirmInstall(true)}>
              Install update
            </Button>
          )}
        </div>
      ) : null}

      {status ? (
        <p
          className="md-update__status"
          data-state={failure?.kind ?? (phase === 'installed' || phase === 'current' || phase === 'ready' ? 'success' : 'busy')}
          role="status"
          aria-live="polite"
        >
          {failure?.kind === 'offline' ? <WifiOff size={14} /> : null}
          {failure?.kind === 'signature' || failure?.kind === 'unavailable' ? <ShieldAlert size={14} /> : null}
          {!failure && (phase === 'current' || phase === 'ready' || phase === 'installed') ? (
            <CheckCircle2 size={14} />
          ) : null}
          <span>{status}</span>
        </p>
      ) : null}
    </div>
  );
}
