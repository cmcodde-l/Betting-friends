import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { captureInstallPrompt } from "./lib/install";
import "./styles.css";

// Hauteur réellement visible (clavier mobile compris) : les écrans s'y adaptent
const vv = window.visualViewport;
if (vv) {
  const set = () => { document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`); if (document.querySelector(".ticket-screen.typing")) window.scrollTo(0, 0); };
  vv.addEventListener("resize", set);
  set();
}

captureInstallPrompt();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
