-- Chat : modifier / supprimer son message, et « vu par »

alter table public.messages add column if not exists edited_at timestamptz;

-- Je peux modifier mes propres messages texte, et seulement leur texte
create policy "je modifie mes messages" on public.messages
  for update to authenticated
  using (user_id = (select auth.uid()) and kind = 'text')
  with check (user_id = (select auth.uid()) and kind = 'text');

create or replace function public.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Les appels serveur (service_role, postgres) restent libres
  if coalesce(auth.role(), 'service_role') <> 'authenticated' then
    return new;
  end if;
  if new.id <> old.id or new.group_id <> old.group_id or new.user_id is distinct from old.user_id
     or new.kind <> old.kind or new.created_at <> old.created_at
     or new.shared_ticket_id is distinct from old.shared_ticket_id
     or new.ticket_id is distinct from old.ticket_id or new.collective_id is distinct from old.collective_id
     or new.dedupe_key is distinct from old.dedupe_key or new.payload is distinct from old.payload then
    raise exception 'Seul le texte du message peut être modifié';
  end if;
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;
create trigger messages_guard_update before update on public.messages
  for each row execute function public.guard_message_update();

-- Dernière lecture du chat par personne (pour « Vu »)
create table public.chat_reads (
  shared_ticket_id uuid not null references public.shared_tickets (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (shared_ticket_id, user_id)
);
alter table public.chat_reads enable row level security;
create policy "lectures visibles par le groupe" on public.chat_reads
  for select to authenticated using (public.is_member(public.shared_group(shared_ticket_id)));

create or replace function public.mark_chat_read(p_ticket uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_member(public.shared_group(p_ticket)) then
    raise exception 'Accès refusé';
  end if;
  insert into public.chat_reads (shared_ticket_id, user_id, read_at)
  values (p_ticket, auth.uid(), now())
  on conflict (shared_ticket_id, user_id) do update set read_at = now();
end;
$$;
revoke execute on function public.mark_chat_read(uuid) from public, anon;
grant execute on function public.mark_chat_read(uuid) to authenticated;

alter publication supabase_realtime add table public.chat_reads;
alter table public.messages replica identity full;
