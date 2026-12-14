import { Component, type ReactNode } from "react";

// Filet de sécurité : au lieu d'une page blanche, on affiche un message avec un bouton pour recharger.
// Une erreur de chargement d'un morceau de l'app (nouvelle version publiée) recharge la page une seule fois, toute seule.
const isChunkError = (e: unknown) => /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk/i.test(String((e as Error)?.message ?? e));

function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem("betsy-reload") ?? 0);
    if (Date.now() - last < 15000) return false;
    sessionStorage.setItem("betsy-reload", String(Date.now()));
  } catch { /* sans stockage : on recharge quand même une fois par erreur */ }
  location.reload();
  return true;
}

// Nouvelle version publiée pendant que l'app est ouverte : les anciens fichiers n'existent plus
window.addEventListener("vite:preloadError", (e) => { e.preventDefault(); reloadOnce(); });
window.addEventListener("unhandledrejection", (e) => { if (isChunkError(e.reason)) reloadOnce(); });

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("Betsy :", error);
    if (isChunkError(error)) reloadOnce();
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen" style={{ justifyContent: "center", alignItems: "center", textAlign: "center", padding: 28, gap: 12 }}>
        <h1 style={{ fontSize: 22 }}>Oups, un souci d'affichage</h1>
        <p className="muted">Rien n'est perdu. Recharge la page pour reprendre.</p>
        <button className="btn primary" onClick={() => location.reload()}>Recharger</button>
        <button className="btn ghost" onClick={() => { this.setState({ error: null }); history.back(); }}>Revenir en arrière</button>
      </div>
    );
  }
}
