import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./ui";

export type SwipeAction = { label: string; icon: string; tone: "ink" | "danger" | "win" | "loss"; onClick: () => void };

// Ligne qu'on glisse vers la gauche pour faire apparaître des actions (remplacer, retirer…).
// Le déplacement est appliqué directement à l'élément (pas de rendu React à chaque mouvement),
// la décision tient compte de la vitesse du geste, et une annulation par le navigateur
// (défilement vertical) ne referme pas la ligne.
export function SwipeRow({ actions, children, open, onOpenChange, side = "right" }: {
  actions: SwipeAction[];
  side?: "left" | "right"; // côté où apparaissent les actions : "right" = on glisse vers la gauche, "left" = vers la droite
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const width = actions.length * 80;
  const sg = side === "left" ? 1 : -1; // sens du déplacement qui ouvre la ligne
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
    if (tray.current) tray.current.style.visibility = sg * to > 0 ? "visible" : "hidden";
  };
  const settle = (isOpen: boolean) => {
    apply(isOpen ? sg * width : 0, true);
    cb.current?.(isOpen);
  };

  // Une seule ligne ouverte à la fois : le parent peut refermer celle-ci
  useEffect(() => {
    if (open === undefined) return;
    if (open !== sg * x.current > 0) apply(open ? sg * width : 0, true);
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
    // La vitesse ne compte que si le doigt bougeait encore au moment où il se lève (sinon c'est un simple relâchement)
    const fresh = performance.now() - s.lt < 90;
    const v = fresh ? sg * s.v : 0;
    const open = sg * pos > 0;
    if (cancelled && s.base === 0 && sg * pos < width * 0.5) settle(false);
    else if (v > 0.45) settle(true); // geste rapide qui ouvre
    else if (v < -0.7 && open) settle(false); // vrai geste rapide qui referme
    else settle(sg * pos > width * (s.base !== 0 ? 0.55 : 0.3));
  };

  return (
    <div className="swipe">
      <div className={`swipe-actions ${side}`} ref={tray} style={{ width }}>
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
            // On attend un vrai mouvement (≈ 10 px) avant de trancher, et l'horizontal gagne à égalité
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
            if (Math.abs(dx) * 1.15 >= Math.abs(dy)) {
              s.axis = "h";
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch { /* sans capture, le geste marche quand même */ }
            } else {
              s.axis = "v";
            }
          }
          if (s.axis !== "h") return;
          let o = sg * (s.base + dx); // position dans le sens de l'ouverture (0 = fermé)
          if (o < 0) o = o / 4; // résistance au-delà du bord
          if (o > width) o = width + (o - width) / 3;
          const to = sg * o;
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
          if (swallowClick.current || sg * x.current > 0) {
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
