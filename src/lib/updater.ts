/**
 * Small, testable helpers for the About update panel. The network and install
 * work stays in @tauri-apps/plugin-updater; this module only turns failures
 * into explicit states and formats progress for the UI.
 */

export type UpdateFailureKind = 'offline' | 'signature' | 'unavailable' | 'error';

export interface UpdateFailure {
  kind: UpdateFailureKind;
  message: string;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? '');
}

export function classifyUpdateError(error: unknown, online = true): UpdateFailure {
  const text = errorText(error);
  if (!online || /offline|dns|network|failed to fetch|error sending request|timed out|timeout|connection|connect|unreachable|ENOTFOUND|ECONN/i.test(text)) {
    return {
      kind: 'offline',
      message: 'You are offline or the update source could not be reached. Check your connection and try again.',
    };
  }
  if (/signature|minisign|trusted comment|public key|verify/i.test(text)) {
    return {
      kind: 'signature',
      message: 'Signature check failed. Meldrift did not install this update. Download the release again from GitHub and report this to the project.',
    };
  }
  if (/not configured|no updater|unsupported|not available/i.test(text)) {
    return {
      kind: 'unavailable',
      message: 'Update checks are not configured in this build. Install a signed Meldrift release to use updates.',
    };
  }
  return {
    kind: 'error',
    message: text.trim() || 'The update could not be checked or installed.',
  };
}

export function downloadPercent(received: number, total: number | null): number | null {
  if (total === null || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((received / total) * 100)));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
