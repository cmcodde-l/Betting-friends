import { useCallback, useEffect, useRef, useState } from "react";
import { notify, supabase } from "../lib/supabase";
import { useRealtime } from "../lib/data";
import { useUserId } from "../lib/auth";
import type { Message } from "../lib/types";
import { errorText } from "../lib/format";
import { Avatar, Sheet, useToast } from "./ui";

type Thread = { ticket_id?: string; collective_id?: string };

const PRESETS = [
  { q: "Cash out ou je laisse courir ?", o: ["💰 Cash out", "🎢 Je laisse courir"] },
  { q: "Je le joue ?", o: ["✅ Fonce", "🛑 Laisse tomber"] },
];

export default function Chat({ thread, names }: { thread: Thread; names: Map<string, { name: string; emoji: string }> }) {
  const me = useUserId();
  const toast = useToast();
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [votes, setVotes] = useState<{ message_id: number; user_id: string; option: number }[]>([]);
  const [text, setText] = useState("");
  const [pollOpen, setPollOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const col = thread.ticket_id ? "ticket_id" : "collective_id";
  const id = (thread.ticket_id ?? thread.collective_id)!;

  const load = useCallback(async () => {
    const { data } = await supabase.from("messages").select("*").eq(col, id).order("created_at").limit(300);
    const list = (data ?? []) as Message[];
    setMsgs(list);
    const polls = list.filter((m) => m.kind === "poll").map((m) => m.id);
    if (polls.length) {
      const { data: v } = await supabase.from("poll_votes").select("*").in("message_id", polls);
      setVotes(v ?? []);
    } else setVotes([]);
  }, [col, id]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(`chat-${id}`, [{ table: "messages", filter: `${col}=eq.${id}` }, { table: "poll_votes" }], load);

  const count = useRef(0);
  useEffect(() => {
    if (msgs.length > count.current && count.current > 0) bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    count.current = msgs.length;
  }, [msgs.length]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const { data, error } = await supabase.from("messages").insert({ ...thread, user_id: me, kind: "text", body }).select("id").single();
    setSending(false);
    if (error) return toast(errorText(error));
    setText("");
    notify("message", data.id);
    load();
  }

  async function createPoll(q: string, options: string[]) {
    const opts = options.map((o) => o.trim()).filter(Boolean).slice(0, 4);
    if (!q.trim() || opts.length < 2) return toast("Une question et au moins 2 choix");
    const { data, error } = await supabase
      .from("messages")
      .insert({ ...thread, user_id: me, kind: "poll", body: q.trim(), payload: { options: opts } })
      .select("id")
      .single();
    if (error) return toast(errorText(error));
    setPollOpen(false);
    notify("poll", data.id);
    load();
  }

  async function vote(messageId: number, option: number) {
    const mine = votes.find((v) => v.message_id === messageId && v.user_id === me);
    const q = mine?.option === option
      ? supabase.from("poll_votes").delete().match({ message_id: messageId, user_id: me })
      : supabase.from("poll_votes").upsert({ message_id: messageId, user_id: me, option });
    const { error } = await q;
    if (error) toast(errorText(error));
    load();
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

  return (
    <div>
      <div className="chat">
        {msgs.length === 0 && <p className="muted small center">Pas encore de message. Lance le chambrage 😏</p>}
        {msgs.map((m) => {
          if (m.kind === "event") {
            return (
              <div key={m.id} className="event-msg">
                {m.body}
                <span className="t">{time(m.created_at)}</span>
              </div>
            );
          }
          const author = m.user_id ? names.get(m.user_id) : undefined;
          if (m.kind === "poll") {
            const opts: string[] = m.payload?.options ?? [];
            const vs = votes.filter((v) => v.message_id === m.id);
            const total = vs.length || 1;
            return (
              <div key={m.id} className="poll">
                <div className="small muted">📊 Sondage de {author?.name ?? "?"} · {time(m.created_at)}</div>
                <h4>{m.body}</h4>
                {opts.map((o, i) => {
                  const n = vs.filter((v) => v.option === i).length;
                  const mine = vs.some((v) => v.option === i && v.user_id === me);
                  const who = vs.filter((v) => v.option === i).map((v) => names.get(v.user_id)?.name ?? "?");
                  return (
                    <button key={i} className={`poll-opt ${mine ? "on" : ""}`} onClick={() => vote(m.id, i)}>
                      <i className="bar" style={{ width: `${(n / total) * 100}%` }} />
                      <span>{o}</span>
                      <span className="small">{n > 0 ? `${n} · ${who.join(", ")}` : ""}</span>
                    </button>
                  );
                })}
              </div>
            );
          }
          const mine = m.user_id === me;
          return (
            <div key={m.id} className={`msg ${mine ? "mine" : ""}`}>
              {!mine && <Avatar emoji={author?.emoji} small />}
              <div className="bubble">
                {!mine && <span className="author">{author?.name ?? "?"}</span>}
                {m.body}
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <div className="composer">
        <button className="iconbtn" onClick={() => setPollOpen(true)} aria-label="Créer un sondage">📊</button>
        <input
          className="input grow"
          placeholder="Écris à tes potes…"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
        />
        <button className="btn primary" onClick={send} disabled={!text.trim() || sending} aria-label="Envoyer">➤</button>
      </div>
      {pollOpen && <PollSheet onClose={() => setPollOpen(false)} onCreate={createPoll} />}
    </div>
  );
}

function PollSheet({ onClose, onCreate }: { onClose: () => void; onCreate: (q: string, o: string[]) => void }) {
  const [q, setQ] = useState(PRESETS[0].q);
  const [opts, setOpts] = useState<string[]>([...PRESETS[0].o, ""]);
  return (
    <Sheet title="Demander au groupe" onClose={onClose}>
      <div className="chips" style={{ marginBottom: 14 }}>
        {PRESETS.map((p) => (
          <button key={p.q} className={`chip ${q === p.q ? "on" : ""}`} onClick={() => { setQ(p.q); setOpts([...p.o, ""]); }}>
            {p.q}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Question</span>
        <input className="input" value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} />
      </label>
      {opts.map((o, i) => (
        <label key={i} className="field">
          <span>Choix {i + 1}</span>
          <input
            className="input"
            value={o}
            maxLength={60}
            onChange={(e) => {
              const next = [...opts];
              next[i] = e.target.value;
              if (i === next.length - 1 && e.target.value && next.length < 4) next.push("");
              setOpts(next);
            }}
          />
        </label>
      ))}
      <button className="btn primary block" onClick={() => onCreate(q, opts)}>Envoyer le sondage</button>
    </Sheet>
  );
}
