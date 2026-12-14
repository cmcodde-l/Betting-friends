import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { notify, supabase } from "../lib/supabase";
import { useRealtime } from "../lib/data";
import { errorText, timeOf } from "../lib/format";
import type { Message } from "../lib/types";
import { Avatar, Icon, Loading, useToast } from "./ui";

// Chat d'un ticket : la liste défile seule, la zone de saisie reste en bas de l'écran
export function Chat({ ticketId, me, who, onCount, onTyping }: {
  onTyping?: (typing: boolean) => void;
  ticketId: string;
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
  const input = useRef<HTMLTextAreaElement>(null);
  const countCb = useRef(onCount);
  countCb.current = onCount;

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("messages")
      .select("id, group_id, shared_ticket_id, user_id, kind, body, created_at")
      .eq("shared_ticket_id", ticketId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return toast(errorText(error));
    const list = ((data ?? []) as Message[]).reverse();
    setMessages(list);
    countCb.current?.(list.length);
  }, [ticketId, toast]);

  useEffect(() => {
    load();
  }, [load]);
  useRealtime(`chat-${ticketId}`, [{ table: "messages", filter: `shared_ticket_id=eq.${ticketId}`, event: "INSERT" }], load);

  // Reste collé en bas quand on y est déjà (ou quand on vient d'écrire)
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Le clavier mobile réduit l'écran : on garde le dernier message visible
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const el = scroller.current;
      if (el && stick.current) el.scrollTop = el.scrollHeight;
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    stick.current = true;
    const { data, error } = await supabase
      .from("messages")
      .insert({ shared_ticket_id: ticketId, user_id: me, kind: "text", body })
      .select("id, group_id, shared_ticket_id, user_id, kind, body, created_at")
      .single();
    setSending(false);
    if (error) return toast(errorText(error));
    setText("");
    setMessages((m) => (m && !m.some((x) => x.id === data.id) ? [...m, data as Message] : m));
    notify("message", data.id);
    input.current?.focus();
  }

  return (
    <>
      <div
        className="scroll chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages === null ? (
          <Loading inline />
        ) : messages.length === 0 ? (
          <p className="chat-empty">Pas encore de message. Donne ton avis sur le ticket.</p>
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
                  <div className="bubble">
                    {!mine && first && <b className="who">{w.name}</b>}
                    <span className="body">{m.body}</span>
                    <time>{timeOf(m.created_at)}</time>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <form className="dock composer" onSubmit={send}>
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={1000}
          placeholder="Écris un message…"
          aria-label="Message"
          onFocus={() => onTyping?.(true)}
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
