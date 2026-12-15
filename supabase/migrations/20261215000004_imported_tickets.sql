-- Ticket importé depuis une capture : déjà joué chez le bookmaker, donc verrouillé d'office
-- (même si des matchs ont commencé). Les matchs ne s'ajoutent qu'à la création (fenêtre de 2 min).
alter table public.shared_tickets add column if not exists imported boolean not null default false;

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
  if new.imported <> old.imported then
    raise exception 'Un ticket importé le reste';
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
  t_imported boolean;
  t_created timestamptz;
begin
  if uid is null then
    return coalesce(new, old);
  end if;
  select mode, created_by, imported, created_at into t_mode, t_owner, t_imported, t_created
    from public.shared_tickets where id = tid;
  if not found then
    return coalesce(new, old); -- suppression du ticket entier
  end if;
  if tg_op = 'UPDATE' and new.event_id = old.event_id and new.pick = old.pick then
    return new; -- résultat, cotes… : toujours possible
  end if;
  if t_imported then
    if tg_op = 'INSERT' and uid = t_owner and now() < t_created + interval '2 minutes' then
      return new; -- création du ticket importé : les matchs déjà commencés sont acceptés
    end if;
    raise exception 'Ticket importé : les matchs ne peuvent plus être modifiés';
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
