// Notifications déclenchées par l'app : nouveau ticket, nouveau collectif,
// sondage (« cash out ou pas ? ») et message dans un chat.
import { admin, errorMessage, isMember, json, preflight, requireUser } from "../_shared/http.ts";
import { groupMemberIds, sendPushes } from "../_shared/push.ts";

const odds = (o: unknown) => (o === null || o === undefined ? "" : ` à ${Number(o).toFixed(2).replace(".", ",")}`);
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

    if (type === "new_ticket") {
      const { data: t } = await admin
        .from("tickets")
        .select("id, user_id, group_id, kind, total_odds, bookmaker, copied_from, selections(count)")
        .eq("id", id)
        .single();
      if (!t || t.user_id !== user.id || t.copied_from) return json({ error: "Ticket introuvable" }, 404);
      const n = (t.selections as any)?.[0]?.count ?? 0;
      const what = t.kind === "combine" ? `un combiné de ${n} sélections` : t.kind === "systeme" ? "un système" : "un pari";
      const ids = await groupMemberIds(t.group_id, user.id);
      const sent = await sendPushes(ids.map((uid) => ({
        userId: uid,
        type: "new_ticket",
        payload: { title: `🎟️ ${name} a posté ${what}${odds(t.total_odds)}`, body: t.bookmaker ? `Chez ${t.bookmaker} — tu suis ou tu joues contre ?` : "Tu suis ou tu joues contre ?", url: `/g/${t.group_id}/t/${t.id}`, tag: `t-${t.id}` },
      })));
      return json({ sent });
    }

    if (type === "collective_open") {
      const { data: c } = await admin.from("collective_tickets").select("id, group_id, title, deadline, created_by").eq("id", id).single();
      if (!c || c.created_by !== user.id) return json({ error: "Collectif introuvable" }, 404);
      const when = new Date(c.deadline).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", minute: "2-digit" });
      const ids = await groupMemberIds(c.group_id, user.id);
      const sent = await sendPushes(ids.map((uid) => ({
        userId: uid,
        type: "collective",
        payload: { title: `🤝 ${name} lance « ${c.title} »`, body: `Propose ta sélection avant ${when}`, url: `/g/${c.group_id}/c/${c.id}`, tag: `coll-${c.id}` },
      })));
      return json({ sent });
    }

    if (type === "poll" || type === "message") {
      const { data: m } = await admin.from("messages").select("id, group_id, ticket_id, collective_id, user_id, kind, body").eq("id", id).single();
      if (!m || m.user_id !== user.id || !(await isMember(user.id, m.group_id))) return json({ error: "Message introuvable" }, 404);
      const url = m.collective_id ? `/g/${m.group_id}/c/${m.collective_id}` : `/g/${m.group_id}/t/${m.ticket_id}`;
      let recipients: string[];
      if (type === "poll") {
        recipients = await groupMemberIds(m.group_id, user.id);
      } else {
        // Participants du fil : auteur du ticket + ceux qui ont écrit, réagi ou suivi
        const set = new Set<string>();
        if (m.ticket_id) {
          const { data: t } = await admin.from("tickets").select("user_id").eq("id", m.ticket_id).single();
          if (t) set.add(t.user_id);
          const { data: f } = await admin.from("ticket_follows").select("user_id").eq("ticket_id", m.ticket_id);
          for (const r of f ?? []) set.add(r.user_id);
        } else {
          const { data: p } = await admin.from("collective_proposals").select("user_id").eq("collective_id", m.collective_id);
          for (const r of p ?? []) set.add(r.user_id);
        }
        const threadCol = m.ticket_id ? "ticket_id" : "collective_id";
        const { data: w } = await admin.from("messages").select("user_id").eq(threadCol, m.ticket_id ?? m.collective_id).not("user_id", "is", null).limit(200);
        for (const r of w ?? []) set.add(r.user_id);
        set.delete(user.id);
        recipients = [...set];
      }
      const sent = await sendPushes(recipients.map((uid) => ({
        userId: uid,
        type: type === "poll" ? "poll" : "chat",
        payload: type === "poll"
          ? { title: `📊 ${name} demande l'avis du groupe`, body: cut(m.body), url, tag: `poll-${m.id}` }
          : { title: `💬 ${name}`, body: cut(m.body), url, tag: `chat-${m.ticket_id ?? m.collective_id}` },
      })));
      return json({ sent });
    }

    if (type === "test") {
      const sent = await sendPushes([{ userId: user.id, type: "ticket", payload: { title: "🔔 Notifications activées", body: "Tu recevras ici le direct de tes paris.", url: "/" } }]);
      return json({ sent });
    }

    return json({ error: "Type inconnu" }, 400);
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
