import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./ui";

export type SwipeAction = { label: string; icon: string; tone: "ink" | "danger" | "win" | "loss"; onClick: () => void };

// Ligne qu'on glisse vers la gauche pour faire apparaître des actions (remplacer, supprimer…)
export function SwipeRow({ actions, children, open, onOpenChange }: {
  actions: SwipeAction[];
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const width = actions.length * 78;
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; base: number; axis?: "h" | "v" } | null>(null);
  const moved = useRef(false);

  // Ouverture/fermeture pilotée par le parent (une seule ligne ouverte à la fois)
  useEffect(() => {
    if (open === undefined) return;
    setX(open ? -width : 0);
  }, [open, width]);

  const settle = (to: number) => {
    setX(to);
    onOpenChange?.(to !== 0);
  };

  if (actions.length === 0) {
    return (
      <div className="swipe">
        <div className="swipe-content">{children}</div>
      </div>
    );
  }

  return (
    <div className="swipe">
      <div className="swipe-actions" style={{ width, visibility: x === 0 && !dragging ? "hidden" : "visible" }} aria-hidden={x === 0}>
        {actions.map((a) => (
          <button key={a.label} className={`swipe-act ${a.tone}`} tabIndex={x === 0 ? -1 : 0} onClick={() => { settle(0); a.onClick(); }}>
            <Icon name={a.icon} size={18} />
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      <div
        className={`swipe-content ${dragging ? "dragging" : ""}`}
        style={{ transform: `translateX(${x}px)` }}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          start.current = { x: e.clientX, y: e.clientY, base: x };
          moved.current = false;
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s) return;
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
          if (!s.axis) {
            if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
              s.axis = "h";
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setDragging(true);
            } else if (Math.abs(dy) > 8) s.axis = "v";
          }
          if (s.axis === "h") {
            moved.current = true;
            setX(Math.max(-width - 24, Math.min(0, s.base + dx)));
          }
        }}
        onPointerUp={() => {
          const s = start.current;
          start.current = null;
          if (s?.axis === "h") {
            setDragging(false);
            settle(x < -width / 3 ? -width : 0);
          }
        }}
        onPointerCancel={() => {
          start.current = null;
          setDragging(false);
          settle(0);
        }}
        onClickCapture={(e) => {
          // Un glissement ou un tap sur une ligne ouverte ne déclenche pas les boutons dessous
          if (moved.current || x !== 0) {
            e.stopPropagation();
            e.preventDefault();
            if (!moved.current) settle(0);
          }
          moved.current = false;
        }}
      >
        {children}
      </div>
    </div>
  );
}
