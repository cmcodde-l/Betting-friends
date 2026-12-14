import { useState } from "react";
import { useInstall } from "../lib/install";
import { Icon, Sheet, useToast } from "./ui";
import { Logo } from "./Logo";

const DISMISS = "app-pari:install-dismissed";

// Mode d'emploi selon le téléphone
export function InstallHelp({ onClose }: { onClose: () => void }) {
  const { platform } = useInstall();
  return (
    <Sheet title="Installer Coteo" onClose={onClose}>
      <div className="install-help">
        {platform !== "android" && (
          <section>
            <h3>Sur iPhone (Safari)</h3>
            <ol>
              <li>Touche le bouton Partager <Icon name="share" size={16} /> en bas de l'écran.</li>
              <li>Choisis « Sur l'écran d'accueil », puis « Ajouter ».</li>
            </ol>
          </section>
        )}
        {platform !== "ios" && (
          <section>
            <h3>Sur Android</h3>
            <ol>
              <li>Chrome : touche le menu <b>⋮</b> en haut à droite, puis « Installer l'application » (ou « Ajouter à l'écran d'accueil »).</li>
              <li>Samsung Internet : menu <b>≡</b>, « Ajouter la page à », puis « Écran d'accueil ».</li>
              <li>Firefox : menu <b>⋮</b>, puis « Installer ».</li>
            </ol>
          </section>
        )}
        <p className="muted small">Coteo s'ouvre ensuite comme une application, en plein écran, et peut t'envoyer des notifications.</p>
      </div>
    </Sheet>
  );
}

export function useInstallAction() {
  const install = useInstall();
  const toast = useToast();
  const [help, setHelp] = useState(false);
  const run = async () => {
    if (install.canPrompt) {
      const ok = await install.prompt();
      if (ok) toast("Coteo est installé sur ton téléphone");
    } else setHelp(true);
  };
  return { ...install, run, help, closeHelp: () => setHelp(false) };
}

// Bandeau discret sur la liste des tickets tant que l'app n'est pas installée
export function InstallBanner() {
  const a = useInstallAction();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(DISMISS) === "1";
    } catch {
      return false;
    }
  });
  if (a.installed || hidden || a.platform === "other") return null;
  return (
    <>
      <div className="install-banner">
        <Logo size={34} />
        <span className="grow">Installe Coteo sur ton écran d'accueil</span>
        <button className="btn small primary" onClick={a.run}>Installer</button>
        <button
          className="icon-btn small"
          aria-label="Masquer"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(DISMISS, "1");
            } catch { /* stockage indisponible */ }
          }}
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      {a.help && <InstallHelp onClose={a.closeHelp} />}
    </>
  );
}
