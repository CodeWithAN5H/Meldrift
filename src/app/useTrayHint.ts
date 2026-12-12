import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@/lib/ipc';
import { useUi } from '@/state/ui';

/* The close button hides the window instead of quitting. Say that once, so
   nobody thinks the app crashed, and name the way out. */
export function useTrayHint(): void {
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    let shown = false;

    void listen('app://hidden-to-tray', () => {
      if (shown) return;
      shown = true;
      useUi.getState().pushToast(
        'Meldrift is still running. Use the tray icon to open or quit.',
        'info',
      );
    })
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
