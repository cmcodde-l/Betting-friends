import { callFn, supabase } from "./supabase";

function b64ToBytes(b64: string): Uint8Array {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function pushSupport(): { ok: boolean; reason?: string } {
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!("serviceWorker" in navigator)) return { ok: false, reason: "Ce navigateur ne gère pas les notifications." };
  if (!("PushManager" in window) || !("Notification" in window)) {
    return {
      ok: false,
      reason: ios && !standalone
        ? "Sur iPhone : touche Partager puis « Sur l'écran d'accueil », ouvre l'app depuis l'icône, puis reviens ici."
        : "Ce navigateur ne gère pas les notifications push.",
    };
  }
  return { ok: true };
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function enablePush(userId: string): Promise<void> {
  const support = pushSupport();
  if (!support.ok) throw new Error(support.reason);
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications refusées. Autorise-les dans les réglages du navigateur.");
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await callFn<{ publicKey: string }>("vapid");
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) as BufferSource });
  }
  const j = sub.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert(
    { user_id: userId, endpoint: sub.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth },
    { onConflict: "endpoint" },
  );
  if (error) throw new Error(error.message);
  await callFn("notify", { body: { type: "test", id: 0 } }).catch(() => {});
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
