/* --------------------------------------------------------------------------
   Camera capture

   Camera is a separate, explicitly started media stream. It is never opened by
   the voice join path, by reconnect or by restoring a workspace. The voice mesh
   attaches this track to a video transceiver on the existing peer connections,
   so camera video does not create a second peer connection.
   -------------------------------------------------------------------------- */

export interface CameraStartOptions {
  width?: number;
  height?: number;
  frameRate?: number;
}

type CameraTrackListener = () => void;

export class CameraEngine {
  private stream: MediaStream | null = null;
  private track: MediaStreamTrack | null = null;
  /** Invalidates a getUserMedia that resolves after stop()/a newer start. */
  private startToken = 0;
  private stopping = false;

  /** Set by the voice store to turn the camera off when Windows removes it. */
  onTrackEnded: CameraTrackListener | null = null;

  get active(): boolean {
    return Boolean(this.stream && this.track && this.track.readyState === 'live');
  }

  get mediaStream(): MediaStream | null {
    return this.stream;
  }

  get videoTrack(): MediaStreamTrack | null {
    return this.track;
  }

  get trackLabel(): string | null {
    return this.track?.label ?? null;
  }

  async start(options: CameraStartOptions = {}): Promise<MediaStream | null> {
    const token = (this.startToken += 1);
    // Suppress an old track's ended listener while replacing it; only this
    // explicit start may re-enable the notification.
    this.stopping = true;
    this.stopCapture();
    if (token !== this.startToken) return null;

    this.stopping = false;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: options.width ?? 1280, max: 1920 },
        height: { ideal: options.height ?? 720, max: 1080 },
        frameRate: { ideal: options.frameRate ?? 30, max: 30 },
        facingMode: 'user',
      },
    });
    if (token !== this.startToken) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    const videoTrack = stream.getVideoTracks()[0] ?? null;
    if (!videoTrack) {
      stream.getTracks().forEach((track) => track.stop());
      this.stopping = true;
      this.stream = null;
      this.track = null;
      throw new DOMException('No camera track was produced', 'NotFoundError');
    }

    this.stream = stream;
    this.track = videoTrack;
    videoTrack.addEventListener(
      'ended',
      () => {
        if (!this.stopping) {
          this.onTrackEnded?.();
          this.stop();
        }
      },
      { once: true },
    );
    return stream;
  }

  stop(): void {
    this.startToken += 1;
    this.stopping = true;
    this.stopCapture();
  }

  private stopCapture(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.track = null;
  }
}

export async function listVideoInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === 'videoinput');
}

export function describeCameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow it in Windows settings and try again.';
    case 'NotFoundError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
      return 'The camera is busy in another application.';
    case 'OverconstrainedError':
      return 'That camera is no longer available. Pick another device.';
    case 'AbortError':
      return 'The camera could not start. Try again.';
    default:
      return error instanceof Error ? error.message : 'Camera could not be started.';
  }
}

export const cameraEngine = new CameraEngine();
