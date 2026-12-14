import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./ui";

export type SwipeAction = { label: string; icon: string; tone: "ink" | "danger" | "win" | "loss"; onClick: () => void };

// Ligne qu'on glisse vers la gauche pour faire apparaître des actions (remplacer, retirer…).
// Le déplacement est appliqué directement à l'élément (pas de rendu React à chaque mouvement),
// la décision tient compte de la vitesse du geste, et une annulation par le navigateur
// (défilement vertical) ne referme pas la ligne.
export function SwipeRow({ actions, children, open, onOpenChange }: {
  actions: SwipeAction[];
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const width = actions.length * 80;
  const content = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const x = useRef(0);
  const g = useRef<{ x0: number; y0: number; base: number; axis?: "h" | "v"; lx: number; lt: number; v: number; id: number } | null>(null);
  const swallowClick = useRef(false);
  const cb = useRef(onOpenChange);
  cb.current = onOpenChange;

  const apply = (to: number, animate: boolean) => {
    x.current = to;
    const el = content.current;
    if (el) {
      el.style.transition = animate ? "transform 0.26s cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
      el.style.transform = to ? `translateX(${to}px)` : "";
    }
    if (tray.current) tray.current.style.visibility = to < 0 ? "visible" : "hidden";
  };
  const settle = (isOpen: boolean) => {
    apply(isOpen ? -width : 0, true);
    cb.current?.(isOpen);
  };

  // Une seule ligne ouverte à la fois : le parent peut refermer celle-ci
  useEffect(() => {
    if (open === undefined) return;
    if (open !== x.current < 0) apply(open ? -width : 0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, width]);

  if (actions.length === 0) {
    return (
      <div className="swipe">
        <div className="swipe-content">{children}</div>
      </div>
    );
  }

  const end = (cancelled: boolean) => {
    const s = g.current;
    g.current = null;
    if (!s || s.axis !== "h") return;
    swallowClick.current = !cancelled;
    const pos = x.current;
    if (s.v < -0.35) settle(true); // geste rapide vers la gauche
    else if (s.v > 0.35) settle(false); // geste rapide vers la droite
    else settle(pos < -width * (s.base < 0 ? 0.6 : 0.35));
  };

  return (
    <div className="swipe">
      <div className="swipe-actions" ref={tray} style={{ width }}>
        {actions.map((a) => (
          <button key={a.label} className={`swipe-act ${a.tone}`} onClick={() => { settle(false); a.onClick(); }}>
            <Icon name={a.icon} size={18} />
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      <div
        ref={content}
        className="swipe-content"
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          const now = performance.now();
          swallowClick.current = false;
          g.current = { x0: e.clientX, y0: e.clientY, base: x.current, lx: e.clientX, lt: now, v: 0, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const s = g.current;
          if (!s || e.pointerId !== s.id) return;
          const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
          if (!s.axis) {
            if (Math.abs(dx) >= 6 && Math.abs(dx) > Math.abs(dy)) {
              s.axis = "h";
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch { /* sans capture, le geste marche quand même */ }
            } else if (Math.abs(dy) >= 8) {
              s.axis = "v";
            }
          }
          if (s.axis !== "h") return;
          let to = s.base + dx;
          if (to > 0) to = to / 4; // résistance au-delà du bord
          if (to < -width) to = -width + (to + width) / 3;
          const now = performance.now();
          const dt = Math.max(1, now - s.lt);
          s.v = 0.7 * ((e.clientX - s.lx) / dt) + 0.3 * s.v;
          s.lx = e.clientX;
          s.lt = now;
          apply(to, false);
        }}
        onPointerUp={() => end(false)}
        onPointerCancel={() => end(true)}
        onLostPointerCapture={() => g.current?.axis === "h" && end(false)}
        onClickCapture={(e) => {
          // Fin d'un glissement, ou tap sur une ligne ouverte : on referme sans déclencher le bouton dessous
          if (swallowClick.current || x.current < 0) {
            e.stopPropagation();
            e.preventDefault();
            if (!swallowClick.current) settle(false);
          }
          swallowClick.current = false;
        }}
      >
        {children}
      </div>
    </div>
  );
}
