-- Tickets fermés (seul le créateur modifie les matchs) ou participatifs (tout le groupe),
-- couleur du picto de chaque pseudo.

alter table public.shared_tickets
  add column if not exists mode text not null default 'open' check (mode in ('open', 'closed'));

alter table public.profiles
  add column if not exists avatar_color text check (avatar_color is null or avatar_color ~ '^#[0-9a-fA-F]{6}$');

-- Le créateur et le mode d'un ticket ne changent pas sous les pieds du groupe :
-- seul le créateur règle le mode, et sur un ticket fermé seul lui le renomme.
create or replace function public.guard_shared_ticket()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    return new;
  end if;
  if new.created_by <> old.created_by or new.group_id <> old.group_id then
    raise exception 'Le créateur et le groupe d''un ticket ne peuvent pas changer';
  end if;
  if new.mode <> old.mode and uid <> old.created_by then
    raise exception 'Seul le créateur du ticket peut changer son mode';
  end if;
  if old.mode = 'closed' and new.title <> old.title and uid <> old.created_by then
    raise exception 'Ticket fermé : seul son créateur peut le renommer';
  end if;
  return new;
end;
$$;

drop trigger if exists shared_tickets_guard on public.shared_tickets;
create trigger shared_tickets_guard
  before update on public.shared_tickets
  for each row execute function public.guard_shared_ticket();

-- Ticket fermé : seul le créateur ajoute, change, remplace ou retire des matchs.
-- (Les résultats et les cotes mises à jour par le serveur restent possibles, comme les votes et le chat.)
create or replace function public.guard_shared_pick()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  tid uuid := coalesce(new.ticket_id, old.ticket_id);
  uid uuid := (select auth.uid());
  lock_at timestamptz;
  t_mode text;
  t_owner uuid;
begin
  if uid is null then
    return coalesce(new, old);
  end if;
  select mode, created_by into t_mode, t_owner from public.shared_tickets where id = tid;
  if not found then
    return coalesce(new, old); -- suppression du ticket entier
  end if;
  if tg_op = 'UPDATE' and new.event_id = old.event_id and new.pick = old.pick then
    return new; -- résultat, cotes… : toujours possible
  end if;
  if t_mode = 'closed' and uid <> t_owner then
    raise exception 'Ticket fermé : seul son créateur peut modifier les matchs';
  end if;
  select min(kickoff) - interval '5 minutes' into lock_at from public.shared_picks where ticket_id = tid;
  if lock_at is not null and now() >= lock_at then
    raise exception 'Ticket verrouillé : le premier match commence dans moins de 5 minutes';
  end if;
  if tg_op <> 'DELETE' and new.kickoff <= now() + interval '5 minutes' then
    raise exception 'Ce match commence dans moins de 5 minutes';
  end if;
  return coalesce(new, old);
end;
$$;
