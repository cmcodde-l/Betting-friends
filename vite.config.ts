import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// BASE_PATH=/App-pari/ pour GitHub Pages ; "/" ailleurs (Netlify, local…)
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
      includeAssets: ["icons/apple-touch-icon.png", "icons/badge-72.png"],
      manifest: {
        name: "App-pari — les paris entre potes",
        short_name: "App-pari",
        description: "Partage tes paris avec tes potes, suis-les en direct et compare vos stats.",
        lang: "fr",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "portrait",
        background_color: "#0b0f0d",
        theme_color: "#0b0f0d",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        // Android : « Partager » une capture de ticket directement vers l'app
        share_target: {
          action: "share-target",
          method: "POST",
          enctype: "multipart/form-data",
          params: { files: [{ name: "image", accept: ["image/*"] }] },
        },
      } as any,
      injectManifest: { globPatterns: ["**/*.{js,css,html,png,svg,woff2}"] },
      devOptions: { enabled: false },
    }),
  ],
});
