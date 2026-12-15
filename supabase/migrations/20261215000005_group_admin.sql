-- Pseudo unique (sans tenir compte de la casse) + réglages de groupe (renommer, ajouter par pseudo, retirer).
create unique index if not exists profiles_pseudo_unique on public.profiles (lower(btrim(display_name)));

create or replace function public.pseudo_available(p_pseudo text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (select 1 from public.profiles where lower(btrim(display_name)) = lower(btrim(p_pseudo)));
$$;
revoke all on function public.pseudo_available(text) from public, anon, authenticated;
grant execute on function public.pseudo_available(text) to service_role;

create or replace function public._group_admin_check(p_group uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  if not exists (select 1 from public.group_members where group_id = p_group and user_id = (select auth.uid()) and role = 'admin') then
    raise exception 'Réservé à l''administrateur du groupe';
  end if;
end;
$$;
revoke all on function public._group_admin_check(uuid) from public, anon, authenticated;

create or replace function public.rename_group(p_group uuid, p_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare n text := btrim(coalesce(p_name, ''));
begin
  perform public._group_admin_check(p_group);
  if char_length(n) not between 1 and 40 then raise exception 'Nom du groupe : entre 1 et 40 caractères'; end if;
  update public.groups set name = n where id = p_group;
end;
$$;

create or replace function public.add_member_by_pseudo(p_group uuid, p_pseudo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare uid uuid;
begin
  perform public._group_admin_check(p_group);
  select id into uid from public.profiles where lower(btrim(display_name)) = lower(btrim(coalesce(p_pseudo, '')));
  if uid is null then raise exception 'Aucun pseudo « % » : vérifie l''orthographe', btrim(coalesce(p_pseudo, '')); end if;
  if exists (select 1 from public.group_members where group_id = p_group and user_id = uid) then
    raise exception 'Cette personne est déjà dans le groupe';
  end if;
  insert into public.group_members (group_id, user_id) values (p_group, uid);
end;
$$;

create or replace function public.remove_member(p_group uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._group_admin_check(p_group);
  if p_user = (select auth.uid()) then raise exception 'Pour partir, utilise « Quitter le groupe »'; end if;
  if not exists (select 1 from public.group_members where group_id = p_group and user_id = p_user and role <> 'admin') then
    raise exception 'Membre introuvable (ou administrateur)';
  end if;
  delete from public.shared_stakes
    where user_id = p_user and ticket_id in (select id from public.shared_tickets where group_id = p_group);
  delete from public.shared_pick_votes
    where user_id = p_user and pick_id in (
      select p.id from public.shared_picks p join public.shared_tickets t on t.id = p.ticket_id where t.group_id = p_group);
  delete from public.group_members where group_id = p_group and user_id = p_user;
end;
$$;

revoke all on function public.rename_group(uuid, text), public.add_member_by_pseudo(uuid, text), public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.rename_group(uuid, text), public.add_member_by_pseudo(uuid, text), public.remove_member(uuid, uuid) to authenticated;
