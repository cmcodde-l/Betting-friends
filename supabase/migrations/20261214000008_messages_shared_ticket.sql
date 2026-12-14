-- Un message appartient à un seul fil : ticket perso, collectif (ancien) ou ticket partagé
alter table public.messages drop constraint if exists messages_check;
alter table public.messages
  add constraint messages_one_thread check (num_nonnulls(ticket_id, collective_id, shared_ticket_id) = 1);
