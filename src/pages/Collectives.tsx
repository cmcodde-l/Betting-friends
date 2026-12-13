import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { notify, supabase } from "../lib/supabase";
import { useRealtime } from "../lib/data";
import { useUserId } from "../lib/auth";
import type { Collective } from "../lib/types";
import { countdown, errorText, STATUS_LABEL } from "../lib/format";
import { Empty, Loading, Sheet, TopBar, useToast } from "../components/ui";
import { GroupHeaderRight, useGroup } from "./GroupLayout";

type Row = Collective & { collective_proposals: { count: number }[]; master?: { status: string; total_odds: number | null } | null };

function defaultDeadline(): string {
  // Samedi prochain 14 h (heure locale), ou dans 24 h si on est déjà le week-end
  const d = new Date();
  const day = d.getDay();
  const add = day === 6 || day === 0 ? 1 : 6 - day;
  d.setDate(d.getDate() + add);
  d.setHours(day === 6 || day === 0 ? d.getHours() : 14, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Collectives() {
  const { group, names } = useGroup();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [create, setCreate] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("collective_tickets")
      .select("*, collective_proposals(count)")
      .eq("group_id", group.id)
      .order("created_at", { ascending: false })
      .limit(50);
    const list = (data ?? []) as Row[];
    const masters = list.map((c) => c.master_ticket_id).filter(Boolean) as string[];
    if (masters.length) {
      const { data: ms } = await supabase.from("tickets").select("id, status, total_odds").in("id", masters);
      for (const c of list) c.master = (ms ?? []).find((m) => m.id === c.master_ticket_id) ?? null;
    }
    setRows(list);
  }, [group.id]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(`cols-${group.id}`, [{ table: "collective_tickets", filter: `group_id=eq.${group.id}` }, { table: "collective_proposals" }], load);

  const open = (rows ?? []).filter((c) => c.status === "open");
  const done = (rows ?? []).filter((c) => c.status === "locked");

  return (
    <>
      <TopBar title="Collectif" sub="On construit le ticket ensemble" right={<GroupHeaderRight />} />
      <main className="content">
        <button className="btn primary block" onClick={() => setCreate(true)}>🤝 Lancer un ticket collectif</button>
        <p className="small muted" style={{ marginTop: 8 }}>
          Chacun propose une sélection avant l'heure limite, le groupe vote, puis le ticket se verrouille. Si ça tombe, l'app désigne le coupable 😄
        </p>
        {rows === null ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty icon="🤝" title="Aucun collectif">
            <p>Lance le premier pour le week-end !</p>
          </Empty>
        ) : (
          <>
            {open.length > 0 && <h2 className="section-title">Ouverts</h2>}
            {open.map((c) => (
              <Link key={c.id} to={`/g/${group.id}/c/${c.id}`} className="list-item">
                <div className="avatar">🗳️</div>
                <div className="grow">
                  <b>{c.title}</b>
                  <span className="small muted">
                    {c.collective_proposals?.[0]?.count ?? 0} proposition(s) · verrouillage dans {countdown(c.deadline)} · par {names.get(c.created_by)?.name ?? "?"}
                  </span>
                </div>
                <span className="muted">›</span>
              </Link>
            ))}
            {done.length > 0 && <h2 className="section-title">Verrouillés</h2>}
            {done.map((c) => (
              <Link key={c.id} to={`/g/${group.id}/c/${c.id}`} className="list-item">
                <div className="avatar">{c.master?.status === "won" ? "🎉" : c.master?.status === "lost" ? "💀" : "🔒"}</div>
                <div className="grow">
                  <b>{c.title}</b>
                  <span className="small muted">
                    {c.master ? `${STATUS_LABEL[c.master.status as keyof typeof STATUS_LABEL]} · cote ${c.master.total_odds ?? "–"}` : "Sans sélection"}
                  </span>
                </div>
                <span className="muted">›</span>
              </Link>
            ))}
          </>
        )}
      </main>
      {create && <CreateSheet onClose={() => setCreate(false)} />}
    </>
  );
}

function CreateSheet({ onClose }: { onClose: () => void }) {
  const { group } = useGroup();
  const me = useUserId();
  const nav = useNavigate();
  const toast = useToast();
  const [title, setTitle] = useState("Le combi du week-end");
  const [deadline, setDeadline] = useState(defaultDeadline());
  const [mode, setMode] = useState<"vote" | "one_each">("vote");
  const [max, setMax] = useState(4);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const when = new Date(deadline);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() + 5 * 60000) return toast("L'heure limite doit être dans le futur");
    setBusy(true);
    const { data, error } = await supabase
      .from("collective_tickets")
      .insert({ group_id: group.id, created_by: me, title: title.trim(), deadline: when.toISOString(), mode, max_selections: max })
      .select("id")
      .single();
    setBusy(false);
    if (error) return toast(errorText(error));
    notify("collective_open", data.id);
    nav(`/g/${group.id}/c/${data.id}`);
  }

  return (
    <Sheet title="Nouveau collectif" onClose={onClose}>
      <label className="field">
        <span>Nom</span>
        <input className="input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>Heure limite des propositions</span>
        <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </label>
      <div className="field">
        <span>Règle</span>
        <div className="seg">
          <button className={mode === "vote" ? "on" : ""} onClick={() => setMode("vote")}>
            Vote<small>les plus votées gagnent</small>
          </button>
          <button className={mode === "one_each" ? "on" : ""} onClick={() => setMode("one_each")}>
            Une chacun<small>chaque pote en met une</small>
          </button>
        </div>
      </div>
      {mode === "vote" && (
        <div className="field">
          <span>Nombre de sélections retenues</span>
          <div className="seg">
            {[2, 3, 4, 5, 6].map((n) => (
              <button key={n} className={max === n ? "on" : ""} onClick={() => setMax(n)}>{n}</button>
            ))}
          </div>
        </div>
      )}
      <button className="btn primary block" disabled={busy || !title.trim()} onClick={submit}>Lancer</button>
    </Sheet>
  );
}
