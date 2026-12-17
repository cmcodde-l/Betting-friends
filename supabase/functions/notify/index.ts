// Notifications déclenchées par l'app : nouveau ticket, message dans un ticket, message dans le chat du groupe.
import { admin, errorMessage, isMember, json, preflight, requireUser } from "../_shared/http.ts";
import { groupMemberIds, sendPushes } from "../_shared/push.ts";

const cut = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);

  try {
    const { type, id } = await req.json();
    const { data: me } = await admin.from("profiles").select("display_name").eq("id", user.id).single();
    const name = me?.display_name ?? "Un pote";

    if (type === "shared_ticket") {
      const { data: t } = await admin.from("shared_tickets").select("id, group_id, title, created_by").eq("id", id).single();
      if (!t || t.created_by !== user.id) return json({ error: "Ticket introuvable" }, 404);
      const ids = await groupMemberIds(t.group_id, user.id);
      const sent = await sendPushes(ids.map((uid) => ({
        userId: uid,
        type: "new_ticket",
        payload: { title: `🎟️ ${name} lance « ${cut(t.title, 50)} »`, body: "Ajoute tes matchs et choisis ta mise.", url: `/g/${t.group_id}/t/${t.id}`, tag: `t-${t.id}` },
      })));
      return json({ sent });
    }

    if (type === "message") {
      const { data: m } = await admin.from("messages").select("id, group_id, shared_ticket_id, user_id, body").eq("id", id).single();
      if (!m || m.user_id !== user.id || !m.shared_ticket_id || !(await isMember(user.id, m.group_id))) {
        return json({ error: "Message introuvable" }, 404);
      }
      const { data: t } = await admin.from("shared_tickets").select("title").eq("id", m.shared_ticket_id).single();
      const ids = await groupMemberIds(m.group_id, user.id);
      const sent = await sendPushes(ids.map((uid) => ({
        userId: uid,
        type: "chat",
        payload: { title: `💬 ${name} · ${cut(t?.title ?? "Ticket", 40)}`, body: cut(m.body), url: `/g/${m.group_id}/t/${m.shared_ticket_id}`, tag: `chat-${m.shared_ticket_id}` },
      })));
      return json({ sent });
    }

    if (type === "group_message") {
      const { data: m } = await admin.from("messages").select("id, group_id, user_id, body, group_chat").eq("id", id).single();
      if (!m || m.user_id !== user.id || !m.group_chat || !(await isMember(user.id, m.group_id))) {
        return json({ error: "Message introuvable" }, 404);
      }
      const { data: g } = await admin.from("groups").select("name").eq("id", m.group_id).single();
      const ids = await groupMemberIds(m.group_id, user.id);
      const sent = await sendPushes(ids.map((uid) => ({
        userId: uid,
        type: "group_chat",
        payload: { title: `💬 ${name} · ${cut(g?.name ?? "Groupe", 40)}`, body: cut(m.body), url: `/g/${m.group_id}`, tag: `gchat-${m.group_id}` },
      })));
      return json({ sent });
    }

    if (type === "test") {
      const sent = await sendPushes([{ userId: user.id, type: "test", payload: { title: "🔔 Notifications activées", body: "Tu seras prévenu des nouveaux tickets et des messages.", url: "/" } }]);
      return json({ sent });
    }

    return json({ error: "Type inconnu" }, 400);
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
