import { useCallback, useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { clampSidebarWidth } from '@/lib/stream/presentation';

/**
 * Shared drag-to-resize behaviour for the Server panels. It follows the same
 * pointer and commit rules as the Room sidebar, but keeps each panel's width
 * independent. Invert the delta for a panel that sits on the right.
 */
export function usePanelResize({
  width,
  enabled,
  invert = false,
  onWidth,
  onCommit,
}: {
  width: number;
  enabled: boolean;
  invert?: boolean;
  onWidth: (width: number) => void;
  onCommit: () => void;
}) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const onStart = useCallback(
    (event: ReactMouseEvent) => {
      if (!enabled) return;
      event.preventDefault();
      dragRef.current = { startX: event.clientX, startWidth: width };
    },
    [enabled, width],
  );

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = (event.clientX - drag.startX) * (invert ? -1 : 1);
      onWidth(clampSidebarWidth(drag.startWidth + delta));
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      onCommit();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, [invert, onWidth, onCommit]);

  return onStart;
}
