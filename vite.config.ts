import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// BASE_PATH=/Betting-friends/ pour GitHub Pages ; "/" ailleurs (Netlify, local…)
const base = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["icons/apple-touch-icon.png", "icons/badge-72.png", "icons/logo.svg"],
      manifest: {
        id: "coteo",
        name: "Coteo — les tickets de foot entre potes",
        short_name: "Coteo",
        description: "Vos tickets de foot à plusieurs : chacun ajoute ses matchs, choisit sa mise et voit son gain.",
        lang: "fr",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "portrait",
        background_color: "#ebefe8",
        theme_color: "#ebefe8",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      } as any,
      injectManifest: { globPatterns: ["**/*.{js,css,html,png,svg,woff2}"] },
      devOptions: { enabled: false },
    }),
  ],
});
