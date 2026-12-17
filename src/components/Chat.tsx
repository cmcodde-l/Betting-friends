import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { notify, supabase } from "../lib/supabase";
import { useRealtime } from "../lib/data";
import { errorText, timeOf } from "../lib/format";
import type { Message } from "../lib/types";
import { Avatar, Icon, Loading, Sheet, useToast } from "./ui";
import { useLongPress } from "../lib/longPress";

// Chat d'un ticket : la liste défile seule, la zone de saisie reste en bas de l'écran
export function Chat({ ticketId, groupId, me, who, onCount, onTyping }: {
  onTyping?: (typing: boolean) => void;
  ticketId?: string; // chat d'un ticket
  groupId?: string; // ou chat du groupe
  me: string;
  who: (id: string | null | undefined) => { name: string; emoji: string; color?: string | null };
  onCount?: (n: number) => void;
}) {
  const toast = useToast();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const pinUntil = useRef(0); // pendant l'ouverture du clavier, on reste collé aux derniers messages
  const input = useRef<HTMLTextAreaElement>(null);
  const [reads, setReads] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const isGroup = !!groupId;
  const scope = (groupId ?? ticketId)!;
  const countCb = useRef(onCount);
  countCb.current = onCount;

  const load = useCallback(async () => {
    let q = supabase.from("messages").select("id, group_id, shared_ticket_id, user_id, kind, body, created_at, edited_at");
    q = isGroup ? q.eq("group_id", scope).eq("group_chat", true) : q.eq("shared_ticket_id", scope);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(200);
    if (error) return toast(errorText(error));
    const list = ((data ?? []) as Message[]).reverse();
    setMessages(list);
    countCb.current?.(list.length);
  }, [scope, isGroup, toast]);

  useEffect(() => {
    load();
  }, [load]);
  // Qui a lu jusqu'où (« Vu par »)
  const loadReads = useCallback(async () => {
    const { data } = isGroup
      ? await supabase.from("group_chat_reads").select("user_id, read_at").eq("group_id", scope)
      : await supabase.from("chat_reads").select("user_id, read_at").eq("shared_ticket_id", scope);
    setReads(Object.fromEntries((data ?? []).map((r: any) => [r.user_id, r.read_at])));
  }, [scope, isGroup]);
  useEffect(() => { loadReads(); }, [loadReads]);
  const markRead = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    (isGroup ? supabase.rpc("mark_group_chat_read", { p_group: scope }) : supabase.rpc("mark_chat_read", { p_ticket: scope })).then(() => {});
  }, [scope, isGroup]);
  useRealtime(`chat-${scope}`, [
    isGroup ? { table: "messages", filter: `group_id=eq.${scope}` } : { table: "messages", filter: `shared_ticket_id=eq.${scope}` }, // nouveaux, modifiés, supprimés
    isGroup ? { table: "group_chat_reads", filter: `group_id=eq.${scope}` } : { table: "chat_reads", filter: `shared_ticket_id=eq.${scope}` },
  ], (payload) => {
    if (payload?.table === "chat_reads" || payload?.table === "group_chat_reads") loadReads();
    else { load(); markRead(); }
  });
  useEffect(() => {
    markRead();
    const onVis = () => markRead();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [markRead]);
  useEffect(() => { if (messages) markRead(); }, [messages?.length, markRead]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reste collé en bas quand on y est déjà (ou quand on vient d'écrire)
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Le clavier mobile réduit l'écran : on garde les derniers messages visibles, sans que la page ne saute
  const pin = useCallback(() => {
    const el = scroller.current;
    if (el && (stick.current || Date.now() < pinUntil.current)) el.scrollTop = el.scrollHeight;
    if (Date.now() < pinUntil.current) window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const vv = window.visualViewport;
    vv?.addEventListener("resize", pin);
    vv?.addEventListener("scroll", pin);
    const ro = typeof ResizeObserver !== "undefined" && scroller.current ? new ResizeObserver(pin) : null;
    if (ro && scroller.current) ro.observe(scroller.current);
    return () => { vv?.removeEventListener("resize", pin); vv?.removeEventListener("scroll", pin); ro?.disconnect(); };
  }, [pin]);
  function onInputFocus() {
    stick.current = true;
    pinUntil.current = Date.now() + 1200;
    [0, 60, 160, 320, 520, 800, 1100].forEach((t) => window.setTimeout(pin, t));
    onTyping?.(true);
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    if (editing) {
      if (body === editing.body) { setEditing(null); setText(""); return; }
      setSending(true);
      const { error: upErr } = await supabase.from("messages").update({ body }).eq("id", editing.id);
      setSending(false);
      if (upErr) return toast(errorText(upErr));
      setMessages((m) => m && m.map((x) => (x.id === editing.id ? { ...x, body, edited_at: new Date().toISOString() } : x)));
      setEditing(null);
      setText("");
      if (input.current) input.current.style.height = "auto";
      return;
    }
    setSending(true);
    stick.current = true;
    const { data, error } = await supabase
      .from("messages")
      .insert(isGroup ? { group_id: scope, group_chat: true, user_id: me, kind: "text", body } : { shared_ticket_id: scope, user_id: me, kind: "text", body })
      .select("id, group_id, shared_ticket_id, user_id, kind, body, created_at, edited_at")
      .single();
    setSending(false);
    if (error) return toast(errorText(error));
    setText("");
    setMessages((m) => (m && !m.some((x) => x.id === data.id) ? [...m, data as Message] : m));
    notify(isGroup ? "group_message" : "message", data.id);
    input.current?.focus();
  }

  async function remove(m: Message) {
    setMenu(null);
    setMessages((cur) => cur && cur.filter((x) => x.id !== m.id));
    const { error } = await supabase.from("messages").delete().eq("id", m.id);
    if (error) { toast(errorText(error)); load(); }
  }
  function startEdit(m: Message) {
    setMenu(null);
    setEditing(m);
    setText(m.body);
    window.setTimeout(() => {
      const el = input.current;
      if (el) { el.focus(); el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 120) + "px"; }
    }, 50);
  }
  async function copy(m: Message) {
    setMenu(null);
    try { await navigator.clipboard.writeText(m.body); toast("Message copié"); } catch { toast("Copie impossible"); }
  }

  // « Vu par » sous mon dernier message
  const lastMine = messages ? [...messages].reverse().find((m) => m.user_id === me) : undefined;
  const seenBy = lastMine ? Object.entries(reads).filter(([uid, at]) => uid !== me && Date.parse(at) >= Date.parse(lastMine.created_at)).map(([uid]) => who(uid).name) : [];

  return (
    <>
      <div
        className="scroll chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          if (Date.now() < pinUntil.current) return;
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages === null ? (
          <Loading inline />
        ) : messages.length === 0 ? (
          <p className="chat-empty">{isGroup ? "Pas encore de message. Lance la discussion du groupe." : "Pas encore de message. Donne ton avis sur le ticket."}</p>
        ) : (
          <ol className="chat-list">
            {messages.map((m, i) => {
              const mine = m.user_id === me;
              const prev = messages[i - 1];
              const first = !prev || prev.user_id !== m.user_id || Date.parse(m.created_at) - Date.parse(prev.created_at) > 10 * 60000;
              const w = who(m.user_id);
              return (
                <li key={m.id} className={`msg ${mine ? "mine" : ""} ${first ? "first" : ""}`}>
                  {!mine && (first ? <Avatar emoji={w.emoji} color={w.color} size={28} /> : <span className="avatar-gap" />)}
                  <Bubble m={m} mine={mine} first={first} name={w.name} onLong={() => setMenu(m)} />
                  {lastMine?.id === m.id && <span className="seen">{seenBy.length ? `Vu par ${seenBy.join(", ")}` : "Envoyé"}</span>}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {menu && (
        <Sheet title="Message" onClose={() => setMenu(null)} top>
          <p className="msg-preview">{menu.body.length > 140 ? menu.body.slice(0, 140) + "…" : menu.body}</p>
          <div className="menu">
            {menu.user_id === me && <button onClick={() => startEdit(menu)}><Icon name="pen" /> Modifier</button>}
            <button onClick={() => copy(menu)}><Icon name="copy" /> Copier</button>
            {menu.user_id === me && <button className="danger" onClick={() => remove(menu)}><Icon name="trash" /> Supprimer le message</button>}
          </div>
        </Sheet>
      )}
      <form className="dock composer" onSubmit={send}>
        {editing && (
          <div className="editing-bar">
            <span><Icon name="pen" size={14} /> Modification du message</span>
            <button type="button" onClick={() => { setEditing(null); setText(""); if (input.current) input.current.style.height = "auto"; }} aria-label="Annuler la modification"><Icon name="x" size={16} /></button>
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={1000}
          placeholder={editing ? "Modifie ton message…" : "Écris un message…"}
          aria-label="Message"
          onFocus={onInputFocus}
          onBlur={() => onTyping?.(false)}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button className="send" disabled={!text.trim() || sending} aria-label="Envoyer">
          <Icon name="send" />
        </button>
      </form>
    </>
  );
}

function Bubble({ m, mine, first, name, onLong }: { m: Message; mine: boolean; first: boolean; name: string; onLong: () => void }) {
  const press = useLongPress(onLong);
  return (
    <div className="bubble" {...press}>
      {!mine && first && <b className="who">{name}</b>}
      <span className="body">{m.body}</span>
      <time>{m.edited_at ? "modifié · " : ""}{timeOf(m.created_at)}</time>
    </div>
  );
}
