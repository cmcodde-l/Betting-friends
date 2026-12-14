/// <reference lib="webworker" />
// Service worker : cache hors ligne et notifications push.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare let self: ServiceWorkerGlobalScope;

// Adresse absolue d'un chemin de l'app (gère un sous-dossier comme /Betting-friends/)
const inApp = (path: string) => new URL(path.replace(/^\//, ""), self.registration.scope).href;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data: any = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { title: "Coteo", body: event.data?.text() ?? "" };
  }
  const options: NotificationOptions & { renotify?: boolean } = {
    body: data.body ?? "",
    icon: inApp("icons/icon-192.png"),
    badge: inApp("icons/badge-72.png"),
    tag: data.tag,
    renotify: !!data.tag,
    data: { url: data.url ?? "/" },
  };
  event.waitUntil(self.registration.showNotification(data.title ?? "Coteo", options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = inApp(event.notification.data?.url ?? "/");
  event.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of list) {
        if ("focus" in c) {
          await (c as WindowClient).navigate(url).catch(() => {});
          return (c as WindowClient).focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
