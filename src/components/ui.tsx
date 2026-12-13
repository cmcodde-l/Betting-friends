import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="grip" />
        {title && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading">
      <div className="spinner" />
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="big">{icon}</div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function TopBar({ title, sub, back, right }: { title: string; sub?: string; back?: string | boolean; right?: ReactNode }) {
  return (
    <header className="topbar">
      {back && (
        typeof back === "string" ? (
          <Link to={back} className="iconbtn" aria-label="Retour">←</Link>
        ) : (
          <button className="iconbtn" onClick={() => history.back()} aria-label="Retour">←</button>
        )
      )}
      <h1>
        {title}
        {sub && <small>{sub}</small>}
      </h1>
      {right}
    </header>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className={`switch ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
  );
}

export function Avatar({ emoji, small }: { emoji?: string | null; small?: boolean }) {
  return <div className={`avatar ${small ? "sm" : ""}`}>{emoji || "⚽"}</div>;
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

export function FormChips({ form }: { form: string | null | undefined }) {
  if (!form) return <span className="faint">–</span>;
  return (
    <span className="form-chips">
      {form.split("").map((c, i) => (
        <i key={i} className={c}>{c === "W" ? "V" : c === "D" ? "N" : "D"}</i>
      ))}
    </span>
  );
}

export function TeamLine({ name, logo }: { name: string; logo?: string | null }) {
  return (
    <span className="team">
      {logo ? <img src={logo} alt="" loading="lazy" /> : null}
      {name}
    </span>
  );
}
