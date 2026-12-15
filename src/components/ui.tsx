import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Book } from "../lib/types";
import { BOOKS } from "../lib/format";

// Petites icônes au trait (SVG), héritent de la couleur du texte
const PATHS: Record<string, string> = {
  back: "M15 5l-7 7 7 7",
  chev: "M9 5l7 7-7 7",
  plus: "M12 5v14M5 12h14",
  chat: "M4 5h16v11H9l-5 4z",
  gear: "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
  up: "M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3",
  down: "M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zM17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17",
  flag: "M4 22V4M4 4h13l-2 4 2 4H4",
  share: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  swap: "M7 7h12l-3-3M17 17H5l3 3",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4",
  send: "M4 12l16-8-6 16-2-6z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  users: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 010 6M18 14c2 .5 3 2.5 3 5",
  pen: "M4 20h4L19 9l-4-4L4 16z",
  copy: "M9 9h11v11H9z M5 15V4h11",
  minus: "M5 12h14",
  lock: "M7 11V8a5 5 0 0110 0v3M5 11h14v10H5z",
  info: "M12 8h.01M11 12h1v5h1M12 3a9 9 0 100 18 9 9 0 000-18z",
  spark: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 20.5c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5",
  crown: "M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z",
  unlock: "M7 11V8a5 5 0 019.6-2M5 11h14v10H5z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  ball: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8l3.5 2.5-1.3 4h-4.4l-1.3-4zM12 3v5M15.5 10.5L20 9M14.2 14.5l2.6 3.6M9.8 14.5l-2.6 3.6M8.5 10.5L4 9",
};

// Fil d'Ariane compact : « Mes groupes › Groupe › … », chaque étape est un lien
export function Crumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav className="crumbs" aria-label="Fil d'Ariane">
      {items.map((it, i) => (
        <span key={i} className="crumb">
          {i > 0 && <span className="sep" aria-hidden="true">›</span>}
          {it.to ? <Link to={it.to}>{it.label}</Link> : <span aria-current="page">{it.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3.2 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ""} />
    </svg>
  );
}

// top : fenêtre posée en haut de l'écran (saisie de texte), toujours au-dessus du clavier
export function Sheet({ title, onClose, children, tall, top }: { title?: string; onClose: () => void; children: ReactNode; tall?: boolean; top?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Rendu directement dans <body> : sur iPhone, une fenêtre « fixed » à l'intérieur d'une zone défilante peut ne plus répondre au toucher
  return createPortal(
    <div className={`sheet-backdrop ${top ? "top" : ""}`} onClick={onClose}>
      <div className={`sheet ${tall ? "tall" : ""}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          {title && <h2>{title}</h2>}
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="x" /></button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Loading({ inline }: { inline?: boolean }) {
  return (
    <div className={inline ? "loading inline" : "loading"} role="status" aria-label="Chargement">
      <div className="spinner" />
    </div>
  );
}

export function Avatar({ emoji, color, size = 32, title }: { emoji?: string | null; color?: string | null; size?: number; title?: string }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.55, ...(color ? { background: color } : null) }} title={title}>
      {emoji || "⚽"}
    </span>
  );
}

export function BookBadge({ book, size = 22 }: { book: Book; size?: number }) {
  const b = BOOKS.find((x) => x.key === book)!;
  return (
    <span className="book-badge" style={{ background: b.color, width: size, height: size, fontSize: size * 0.55 }} title={b.name} aria-label={b.name}>
      {b.short}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className={`switch ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

const ToastCtx = createContext<(msg: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg((cur) => (cur === m ? null : cur)), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
