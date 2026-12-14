import { useEffect, type RefObject } from "react";

// Un glissement horizontal (dans un sens ou dans l'autre) sur l'écran déclenche `onSwipe`.
// L'écran suit le doigt un peu, puis revient. Ignoré dans les champs, les feuilles et les rangées qui défilent.
export function useSwipeNav(ref: RefObject<HTMLElement>, onSwipe: () => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let sx = 0, sy = 0, t0 = 0, dx = 0;
    let tracking = false, horizontal = false;
    const skip = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input, textarea, select, .filters, .sheet-backdrop, [data-noswipe]");
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || skip(e.target)) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      t0 = Date.now();
      dx = 0;
      tracking = true;
      horizontal = false;
    };
    const move = (e: TouchEvent) => {
      if (!tracking) return;
      dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (!horizontal) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) tracking = false; // c'est un défilement vertical
        else if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) horizontal = true;
      }
      if (horizontal) {
        el.style.transition = "none";
        el.style.transform = `translateX(${Math.max(-90, Math.min(90, dx * 0.4))}px)`;
      }
    };
    const end = () => {
      if (!tracking) return;
      tracking = false;
      const fast = Date.now() - t0 < 450;
      const go = horizontal && (Math.abs(dx) > 90 || (Math.abs(dx) > 55 && fast));
      el.style.transition = "transform 0.18s ease-out";
      el.style.transform = "";
      horizontal = false;
      if (go) onSwipe();
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: true });
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", end, { passive: true });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
      el.style.transform = "";
    };
  }, [ref, onSwipe]);
}
