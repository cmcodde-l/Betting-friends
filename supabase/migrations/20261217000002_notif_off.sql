-- Notifications au choix : notif_off liste les types coupés par la personne (new_ticket, chat, group_chat).
alter table public.profiles add column if not exists notif_off text[] not null default '{group_chat}';
update public.profiles set notif_off = case notif_level
  when 'tout' then '{}'::text[]
  when 'essentiel' then '{chat,group_chat}'::text[]
  else '{new_ticket,chat,group_chat}'::text[] end;
