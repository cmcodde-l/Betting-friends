// Appelée chaque minute par pg_cron :
//  1. verrouille les tickets collectifs arrivés à échéance ;
//  2. rafraîchit les matchs en cours sur lesquels quelqu'un a un pari ;
//  3. règle les sélections et les tickets, poste les événements dans les chats
//     et envoie les notifications push.
import { admin, errorMessage, json, preflight } from "../_shared/http.ts";
import { af, FINAL_STATUSES, hasFootballKey, LIVE_STATUSES, mapFixture, quota, upsertFixtures } from "../_shared/football.ts";
import { evaluate, ticketOutcome } from "../_shared/evaluate.ts";
import { groupMemberIds, PushPayload, sendPushes } from "../_shared/push.ts";

type Push = { userId: string; type: string; payload: PushPayload };
type Msg = { ticket_id?: string; collective_id?: string; body: string; dedupe_key: string; payload?: unknown };

const odds = (o: unknown) => (o === null || o === undefined ? "?" : Number(o).toFixed(2).replace(".", ","));
const euros = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2).replace(".", ",")} €`;
const kindLabel = (k: string) => (k === "combine" ? "combiné" : k === "systeme" ? "système" : "pari");
const score = (f: any) => `${f.home_name} ${f.home_goals ?? 0}-${f.away_goals ?? 0} ${f.away_name}`;
const minute = (f: any) => (f.elapsed ? ` (${f.elapsed}')` : "");
const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

function thread(t: any): { ticket_id?: string; collective_id?: string } {
  if (t.collective_id) return { collective_id: t.collective_id };
  return { ticket_id: t.copied_from ?? t.id };
}

function ticketUrl(t: any): string {
  if (t.collective_id) return `/g/${t.group_id}/c/${t.collective_id}`;
  return `/g/${t.group_id}/t/${t.copied_from ?? t.id}`;
}

function evKey(e: any) {
  return `${e.type}|${e.detail}|${e.player}|${e.min}|${e.extra}|${e.team_id}`;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;

  const secret = req.headers.get("x-cron-secret");
  const { data: expected } = await admin.rpc("server_get_config", { p_key: "cron_secret" });
  if (!secret || !expected || secret !== expected) return json({ error: "Interdit" }, 401);

  const report: Record<string, unknown> = { locked: 0, fetched: 0, selections: 0, tickets: 0, messages: 0, pushes: 0 };
  const pushes: Push[] = [];
  const msgs: Msg[] = [];
  const nowIso = new Date().toISOString();

  try {
    // ------------------------------------------------------------------
    // 1. Collectifs arrivés à échéance
    // ------------------------------------------------------------------
    const { data: toLock } = await admin
      .from("collective_tickets")
      .select("id, group_id, title")
      .eq("status", "open")
      .lte("deadline", nowIso);
    for (const c of toLock ?? []) {
      const { data: master, error } = await admin.rpc("lock_collective", { p_id: c.id });
      if (error) {
        console.error("lock", error.message);
        continue;
      }
      report.locked = (report.locked as number) + 1;
      msgs.push({
        collective_id: c.id,
        body: master
          ? "🔒 Collectif verrouillé ! Jouez le ticket chez votre bookmaker puis appuyez sur « Je l'ai joué »."
          : "🔒 Collectif verrouillé… sans aucune sélection proposée.",
        dedupe_key: `locked:${c.id}`,
      });
      if (master) {
        for (const uid of await groupMemberIds(c.group_id)) {
          pushes.push({
            userId: uid,
            type: "collective",
            payload: { title: `🔒 « ${c.title} » est prêt`, body: "Le ticket collectif est verrouillé : à vous de le jouer !", url: `/g/${c.group_id}/c/${c.id}`, tag: `coll-${c.id}` },
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 2. Rafraîchissement des matchs suivis
    // ------------------------------------------------------------------
    const changes = new Map<number, { before: any | null; after: any }>();
    if (hasFootballKey()) {
      const { data: idRows, error } = await admin.rpc("server_fixtures_to_sync");
      if (error) throw new Error(error.message);
      const ids = (idRows ?? []).map((r: any) => Number(r.fixture_id ?? r));
      if (ids.length) {
        const { data: beforeRows } = await admin.from("fixtures").select("*").in("id", ids);
        const before = new Map((beforeRows ?? []).map((r: any) => [Number(r.id), r]));
        for (let i = 0; i < ids.length; i += 20) {
          const chunk = ids.slice(i, i + 20);
          const rows = (await af("/fixtures", { ids: chunk.join("-"), timezone: "Europe/Paris" })).map(mapFixture);
          await upsertFixtures(rows);
          report.fetched = (report.fetched as number) + rows.length;
          for (const r of rows) {
            const b = before.get(Number(r.id)) ?? null;
            changes.set(Number(r.id), { before: b, after: { ...(b ?? {}), ...r } });
          }
        }
      }
      report.quota_remaining = quota.remaining;
    }

    // ------------------------------------------------------------------
    // 3. Sélections en attente dont le match a commencé
    // ------------------------------------------------------------------
    const { data: sels, error: selErr } = await admin
      .from("selections")
      .select(
        "id, ticket_id, fixture_id, market, pick, line, label, event_label, odds, status, live_state, proposed_by, " +
          "fixtures!inner(*), tickets!inner(id, user_id, group_id, kind, total_odds, status, copied_from, collective_id, is_collective, comment)",
      )
      .eq("status", "pending")
      .not("fixture_id", "is", null)
      .lte("fixtures.kickoff", nowIso);
    if (selErr) throw new Error(selErr.message);

    const settledSels: { s: any; t: any; status: string; note?: string }[] = [];
    const touched = new Set<string>();
    const byFixture = new Map<number, { s: any; t: any; ev: any }[]>();

    for (const s of (sels ?? []) as any[]) {
      const fx = one(s.fixtures);
      const t = one(s.tickets);
      if (!fx || !t) continue;
      const ev = evaluate(s, fx);
      if (ev.status !== s.status || (ev.live_state ?? null) !== (s.live_state ?? null)) {
        const { error } = await admin
          .from("selections")
          .update({ status: ev.status, live_state: ev.live_state, settled_by: ev.status === "pending" ? null : "auto" })
          .eq("id", s.id);
        if (error) console.error("selection", error.message);
        report.selections = (report.selections as number) + 1;
      }
      if (ev.status !== "pending") {
        touched.add(t.id);
        settledSels.push({ s, t, status: ev.status, note: ev.note });
      }
      const list = byFixture.get(Number(fx.id)) ?? [];
      list.push({ s, t, ev });
      byFixture.set(Number(fx.id), list);
    }

    // Noms (pour « coupable », « Max a passé son combiné »)
    const nameIds = new Set<string>();
    for (const { s, t } of settledSels) {
      nameIds.add(t.user_id);
      if (s.proposed_by) nameIds.add(s.proposed_by);
    }

    // ------------------------------------------------------------------
    // 4. Événements de match (coup d'envoi, buts, rouges, fin)
    // ------------------------------------------------------------------
    for (const [fid, { before, after }] of changes) {
      const bets = byFixture.get(fid) ?? [];
      if (bets.length === 0) continue;
      const threads = new Map<string, { ticket_id?: string; collective_id?: string }>();
      for (const { t } of bets) {
        const th = thread(t);
        threads.set(th.ticket_id ?? th.collective_id!, th);
      }
      const post = (body: string, key: string) => {
        for (const th of threads.values()) msgs.push({ ...th, body, dedupe_key: key });
      };
      const notifyOwners = (type: string, title: string) => {
        const perUser = new Map<string, { t: any; lines: string[] }>();
        for (const { s, t, ev } of bets) {
          if (t.is_collective) continue;
          const entry = perUser.get(t.user_id) ?? { t, lines: [] };
          const state = ev.status === "won" ? "✅ validé" : ev.status === "lost" ? "❌ perdu" : ev.note
            ? ev.note
            : ev.live_state === "winning" ? "✅ en bonne voie" : ev.live_state === "losing" ? "⚠️ mal parti" : "";
          entry.lines.push(`« ${s.label} » ${state}`.trim());
          perUser.set(t.user_id, entry);
        }
        for (const [uid, { t, lines }] of perUser) {
          pushes.push({ userId: uid, type, payload: { title, body: lines.slice(0, 3).join(" · "), url: ticketUrl(t), tag: `fx-${fid}` } });
        }
      };

      const wasNotStarted = !before || ["NS", "TBD"].includes(before.status);
      if (wasNotStarted && LIVE_STATUSES.includes(after.status)) {
        post(`▶️ Coup d'envoi : ${after.home_name} - ${after.away_name}`, `ko:${fid}`);
        notifyOwners("kickoff", `▶️ C'est parti : ${after.home_name} - ${after.away_name}`);
      }

      const goalsBefore = (before?.home_goals ?? 0) + (before?.away_goals ?? 0);
      const goalsAfter = (after.home_goals ?? 0) + (after.away_goals ?? 0);
      if (before && after.home_goals !== null && goalsAfter !== goalsBefore) {
        if (goalsAfter > goalsBefore) {
          const known = new Set((before.events ?? []).map(evKey));
          const goal = (after.events ?? []).filter((e: any) => e.type === "Goal" && !known.has(evKey(e))).pop();
          const who = goal?.player ? ` de ${goal.player}` : "";
          const body = `⚽ But${who} ! ${score(after)}${minute(after)}`;
          post(body, `goal:${fid}:${after.home_goals}-${after.away_goals}`);
          notifyOwners("goal", body);
        } else {
          post(`🚫 But annulé : ${score(after)}${minute(after)}`, `nogoal:${fid}:${after.home_goals}-${after.away_goals}`);
        }
      }

      const knownCards = new Set((before?.events ?? []).map(evKey));
      for (const e of (after.events ?? []).filter((e: any) => e.type === "Card" && !knownCards.has(evKey(e)))) {
        if (!before) continue;
        const team = e.team_id === after.home_id ? after.home_name : after.away_name;
        const body = `🟥 Carton rouge${e.player ? ` pour ${e.player}` : ""} (${team}) ${e.min ?? ""}'`;
        post(body, `red:${fid}:${e.player}:${e.min}`);
        notifyOwners("red", body);
      }

      if (FINAL_STATUSES.includes(after.status) && !(before && FINAL_STATUSES.includes(before.status))) {
        post(`🏁 Fin du match : ${score(after)}`, `ft:${fid}`);
      }
    }

    // ------------------------------------------------------------------
    // 5. Règlement des tickets touchés
    // ------------------------------------------------------------------
    const tickets: any[] = [];
    if (touched.size) {
      const { data, error } = await admin
        .from("tickets")
        .select("id, user_id, group_id, kind, total_odds, status, copied_from, collective_id, is_collective, comment, selections(id, status, odds, label, event_label, proposed_by), ticket_money(stake)")
        .in("id", [...touched]);
      if (error) throw new Error(error.message);
      tickets.push(...(data ?? []));
      for (const t of tickets) nameIds.add(t.user_id);
    }
    const names = new Map<string, string>();
    if (nameIds.size) {
      const { data } = await admin.from("profiles").select("id, display_name").in("id", [...nameIds]);
      for (const p of data ?? []) names.set(p.id, p.display_name);
    }

    const ticketState = new Map<string, { outcome: string; pending: number; odds: number | null }>();
    for (const t of tickets) {
      const sels = t.selections ?? [];
      const out = ticketOutcome(t.kind, sels, t.total_odds);
      const pending = sels.filter((s: any) => s.status === "pending").length;
      ticketState.set(t.id, { outcome: out.status, pending, odds: out.odds ?? t.total_odds });
      if (out.status === "pending" || t.status !== "pending") continue;

      await admin.from("tickets").update({ status: out.status, settled_at: nowIso }).eq("id", t.id);
      report.tickets = (report.tickets as number) + 1;
      const stake = one<any>(t.ticket_money)?.stake;
      let payout: number | null = null;
      if (stake !== null && stake !== undefined) {
        const st = Number(stake);
        payout = out.status === "won" ? Math.round(st * Number(out.odds ?? t.total_odds ?? 1) * 100) / 100 : out.status === "lost" ? 0 : st;
        await admin.from("ticket_money").upsert({ ticket_id: t.id, stake: st, payout });
      }

      const lostSels = sels.filter((s: any) => s.status === "lost");
      const byOne = out.status === "lost" && lostSels.length === 1 && sels.length >= 2;
      const culprit = byOne ? lostSels[0] : null;
      const culpritName = culprit?.proposed_by ? names.get(culprit.proposed_by) : null;
      const owner = names.get(t.user_id) ?? "Quelqu'un";
      const title = t.is_collective ? `le collectif « ${t.comment ?? "du groupe"} »` : `${kindLabel(t.kind)} à ${odds(out.odds ?? t.total_odds)}`;

      // Message dans le chat (ticket d'origine ou collectif uniquement)
      if (!t.copied_from) {
        let body: string;
        if (out.status === "won") body = `🎉 Gagné ! ${t.is_collective ? `Le collectif passe à ${odds(out.odds)}` : `Le ${title} passe`} !`;
        else if (out.status === "void") body = "↩️ Ticket remboursé.";
        else if (byOne) body = `💀 Perdu à une sélection près : « ${culprit.label} » (${culprit.event_label})${culpritName ? ` — coupable : ${culpritName} 😬` : ""}`;
        else body = `💀 Ticket perdu (${lostSels.length} sélection${lostSels.length > 1 ? "s" : ""} ratée${lostSels.length > 1 ? "s" : ""}).`;
        msgs.push({ ...thread(t), body, dedupe_key: `ticket:${t.id}:${out.status}`, payload: { by_one: byOne } });
      }

      // Notification au propriétaire
      if (!t.is_collective) {
        const gain = payout !== null && stake ? ` (${euros(payout - Number(stake))})` : "";
        pushes.push({
          userId: t.user_id,
          type: "ticket",
          payload: out.status === "won"
            ? { title: "🎉 Ticket gagné !", body: `Ton ${kindLabel(t.kind)} à ${odds(out.odds ?? t.total_odds)} passe${gain}`, url: ticketUrl(t), tag: `t-${t.id}` }
            : out.status === "void"
            ? { title: "↩️ Ticket remboursé", body: `Ton ${kindLabel(t.kind)} est remboursé`, url: ticketUrl(t), tag: `t-${t.id}` }
            : { title: byOne ? "💀 Perdu à une sélection…" : "💀 Ticket perdu", body: byOne ? `« ${culprit.label} » fait tomber ton ${kindLabel(t.kind)}` : `Ton ${kindLabel(t.kind)} à ${odds(t.total_odds)} ne passe pas`, url: ticketUrl(t), tag: `t-${t.id}` },
        });
      }

      // Notification aux potes (ticket d'origine ou collectif)
      if (!t.copied_from) {
        const { data: copies } = await admin.from("tickets").select("user_id").eq("copied_from", t.id);
        const skip = new Set([t.is_collective ? "" : t.user_id, ...(copies ?? []).map((c: any) => c.user_id)]);
        for (const uid of await groupMemberIds(t.group_id)) {
          if (skip.has(uid)) continue;
          if (t.is_collective) {
            pushes.push({
              userId: uid,
              type: "collective",
              payload: out.status === "won"
                ? { title: "🎉 Collectif gagnant !", body: `« ${t.comment ?? "Collectif"} » passe à ${odds(out.odds)}`, url: ticketUrl(t) }
                : { title: "💀 Collectif perdu", body: culpritName ? `Coupable : ${culpritName} (« ${culprit.label} »)` : `« ${t.comment ?? "Collectif"} » ne passe pas`, url: ticketUrl(t) },
            });
          } else if (out.status === "won") {
            pushes.push({ userId: uid, type: "friend_won", payload: { title: `🎉 ${owner} a passé son ${kindLabel(t.kind)} !`, body: `Cote ${odds(out.odds ?? t.total_odds)}`, url: ticketUrl(t) } });
          } else if (out.status === "lost") {
            pushes.push({ userId: uid, type: "friend_lost", payload: { title: `💀 ${owner} tombe${byOne ? " à une sélection" : ""}`, body: byOne ? `« ${culprit.label} » l'a trahi` : `Son ${kindLabel(t.kind)} à ${odds(t.total_odds)} ne passe pas`, url: ticketUrl(t) } });
          }
        }
      }
    }

    // Messages et notifications par sélection réglée
    for (const { s, t, status } of settledSels) {
      const icon = status === "won" ? "✅" : status === "lost" ? "❌" : "↩️";
      const verb = status === "won" ? "validée" : status === "lost" ? "perdue" : "remboursée";
      const by = s.proposed_by && t.is_collective ? ` (proposée par ${names.get(s.proposed_by) ?? "?"})` : "";
      msgs.push({
        ...thread(t),
        body: `${icon} Sélection ${verb} : « ${s.label} » — ${s.event_label}${by}`,
        dedupe_key: `sel:${s.fixture_id}:${s.market}:${s.pick}:${s.line}:${status}`,
      });
      const st = ticketState.get(t.id);
      if (t.is_collective || !st || st.outcome !== "pending") continue; // le résultat du ticket est notifié à part
      const body = status === "won"
        ? st.pending === 1 ? `Plus qu'une sélection pour ton ${kindLabel(t.kind)} à ${odds(t.total_odds)} ! 🔥` : `Encore ${st.pending} sélections à passer`
        : status === "void" ? "Sélection remboursée, le reste du ticket continue" : "";
      if (body) pushes.push({ userId: t.user_id, type: "selection", payload: { title: `${icon} ${s.label}`, body, url: ticketUrl(t), tag: `t-${t.id}` } });
    }

    // ------------------------------------------------------------------
    // 6. Écriture des messages (sans doublons) puis envoi des push
    // ------------------------------------------------------------------
    const seen = new Set<string>();
    for (const m of msgs) {
      const k = `${m.ticket_id ?? m.collective_id}|${m.dedupe_key}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const { error } = await admin.from("messages").insert({ ...m, kind: "event", user_id: null });
      if (!error) report.messages = (report.messages as number) + 1;
      else if (error.code !== "23505") console.error("message", error.message);
    }
    report.pushes = await sendPushes(pushes);
    return json(report);
  } catch (e) {
    console.error("live-sync", errorMessage(e));
    return json({ ...report, error: errorMessage(e) }, 500);
  }
});
