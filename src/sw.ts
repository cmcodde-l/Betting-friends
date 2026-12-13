/// <reference lib="webworker" />
// Service worker : cache hors ligne, notifications push et réception des
// captures partagées depuis Android (« Partager » → App-pari).
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare let self: ServiceWorkerGlobalScope;

// Adresse absolue d'un chemin de l'app (gère un sous-dossier comme /App-pari/)
const inApp = (path: string) => new URL(path.replace(/^\//, ""), self.registration.scope).href;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/\/share-target$/] }));

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && url.pathname.endsWith("/share-target")) {
    event.respondWith(
      (async () => {
        const form = await event.request.formData();
        const file = form.get("image");
        if (file instanceof File) {
          const cache = await caches.open("partage");
          await cache.put("/capture-partagee", new Response(file, { headers: { "content-type": file.type || "image/jpeg" } }));
        }
        return Response.redirect(inApp("partage"), 303);
      })(),
    );
  }
});

self.addEventListener("push", (event) => {
  let data: any = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { title: "App-pari", body: event.data?.text() ?? "" };
  }
  const options: NotificationOptions & { renotify?: boolean } = {
    body: data.body ?? "",
    icon: inApp("icons/icon-192.png"),
    badge: inApp("icons/badge-72.png"),
    tag: data.tag,
    renotify: !!data.tag,
    data: { url: data.url ?? "/" },
  };
  event.waitUntil(self.registration.showNotification(data.title ?? "App-pari", options));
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
