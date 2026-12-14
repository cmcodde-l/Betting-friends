import { useRef } from "react";

// Appui long (≈ 0,45 s) sans bouger. Un appui court garde son comportement normal.
export function useLongPress(onLong: () => void, ms = 450) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fired.current = false;
      origin.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = window.setTimeout(() => {
        fired.current = true;
        try { navigator.vibrate?.(12); } catch { /* sans vibration */ }
        onLong();
      }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (timer.current && Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!fired.current) { fired.current = true; onLong(); } },
  };
}
