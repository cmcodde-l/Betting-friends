// Notifications Web Push (VAPID). Les clés sont générées au premier usage et
// stockées dans private.config : elles ne quittent jamais le serveur.
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { admin } from "./http.ts";

let appServer: webpush.ApplicationServer | null = null;
let vapidKeys: CryptoKeyPair | null = null;

async function loadKeys(): Promise<CryptoKeyPair> {
  if (vapidKeys) return vapidKeys;
  const { data: stored } = await admin.rpc("server_get_config", { p_key: "vapid_keys" });
  let raw = stored as string | null;
  if (!raw) {
    const keys = await webpush.generateVapidKeys({ extractable: true });
    const exported = await webpush.exportVapidKeys(keys);
    const { data } = await admin.rpc("server_set_config", { p_key: "vapid_keys", p_value: JSON.stringify(exported) });
    raw = data as string; // si deux appels se croisent, on garde la première paire enregistrée
  }
  vapidKeys = await webpush.importVapidKeys(JSON.parse(raw), { extractable: false });
  return vapidKeys;
}

export async function vapidPublicKey(): Promise<string> {
  return await webpush.exportApplicationServerKey(await loadKeys());
}

async function server(): Promise<webpush.ApplicationServer> {
  if (appServer) return appServer;
  appServer = await webpush.ApplicationServer.new({
    contactInformation: Deno.env.get("PUSH_CONTACT") ?? "https://github.com/cmcodde-l/App-pari",
    vapidKeys: await loadKeys(),
  });
  return appServer;
}

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

// Chaque personne choisit les notifications qu'elle reçoit : profiles.notif_off liste celles qu'elle a coupées.
export async function prefsFor(userIds: string[]): Promise<Map<string, { off: Set<string>; none: boolean }>> {
  const map = new Map<string, { off: Set<string>; none: boolean }>();
  if (userIds.length === 0) return map;
  const { data } = await admin.from("profiles").select("id, notif_level, notif_off").in("id", userIds);
  for (const p of data ?? []) map.set(p.id, { off: new Set((p.notif_off ?? []) as string[]), none: p.notif_level === "aucune" });
  return map;
}

// Envoie une liste de notifications (un message par utilisateur) en respectant les préférences
export async function sendPushes(items: { userId: string; type: string; payload: PushPayload }[]): Promise<number> {
  if (items.length === 0) return 0;
  const userIds = [...new Set(items.map((i) => i.userId))];
  const prefs = await prefsFor(userIds);
  const allowed = items.filter((i) => {
    const p = prefs.get(i.userId);
    return p && !p.none && !p.off.has(i.type);
  });
  if (allowed.length === 0) return 0;

  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .in("user_id", [...new Set(allowed.map((i) => i.userId))]);
  if (!subs || subs.length === 0) return 0;

  const as = await server();
  let sent = 0;
  const gone: number[] = [];
  await Promise.all(
    allowed.flatMap((item) =>
      subs
        .filter((s) => s.user_id === item.userId)
        .map(async (s) => {
          try {
            await as
              .subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
              .pushTextMessage(JSON.stringify(item.payload), { ttl: 3600, urgency: webpush.Urgency.High });
            sent++;
          } catch (e) {
            if (e instanceof webpush.PushMessageError && (e.isGone() || e.response.status === 404)) gone.push(s.id);
            else console.error("push", e instanceof Error ? e.message : String(e));
          }
        })
    ),
  );
  if (gone.length) await admin.from("push_subscriptions").delete().in("id", gone);
  return sent;
}

export async function groupMemberIds(groupId: string, except?: string): Promise<string[]> {
  const { data } = await admin.from("group_members").select("user_id").eq("group_id", groupId);
  return (data ?? []).map((m) => m.user_id).filter((id) => id !== except);
}
