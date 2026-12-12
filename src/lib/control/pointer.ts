/* --------------------------------------------------------------------------
   Absolute pointer mapping for remote control.

   The stream is drawn with `object-fit: contain`, so the picture can have
   black bars on two sides. A position over the element is mapped onto the
   picture itself (0..1 on each axis); a point over a bar is outside it.
   -------------------------------------------------------------------------- */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Maps a client point to 0..1 coordinates on a contained picture of
 * `mediaWidth`×`mediaHeight` drawn in `box`. Returns null when the picture
 * has no size yet or the point is outside it.
 */
export function pointOnPicture(
  box: Box,
  mediaWidth: number,
  mediaHeight: number,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (!(mediaWidth > 0 && mediaHeight > 0 && box.width > 0 && box.height > 0)) return null;
  const scale = Math.min(box.width / mediaWidth, box.height / mediaHeight);
  const width = mediaWidth * scale;
  const height = mediaHeight * scale;
  const left = box.left + (box.width - width) / 2;
  const top = box.top + (box.height - height) / 2;
  const x = (clientX - left) / width;
  const y = (clientY - top) / height;
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  return { x, y };
}

/** Same as `pointOnPicture`, read from a playing video element. */
export function pointOnVideo(
  video: HTMLVideoElement | null,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (!video) return null;
  const rect = video.getBoundingClientRect();
  return pointOnPicture(
    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    video.videoWidth,
    video.videoHeight,
    clientX,
    clientY,
  );
}
