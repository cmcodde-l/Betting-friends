-- Quitter un groupe : on retire l'appartenance, ses mises et ses votes dans ce groupe.
-- Les tickets et les matchs qu'il a ajoutés restent (affichés « ancien membre »).
-- S'il ne reste plus d'administrateur, le membre le plus ancien le devient ;
-- s'il ne reste personne, le groupe est supprimé.
create or replace function public.leave_group(p_group uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  heir uuid;
begin
  if uid is null then raise exception 'Non connecté'; end if;
  if not exists (select 1 from public.group_members where group_id = p_group and user_id = uid) then
    raise exception 'Tu ne fais pas partie de ce groupe';
  end if;

  delete from public.shared_stakes
    where user_id = uid and ticket_id in (select id from public.shared_tickets where group_id = p_group);
  delete from public.shared_pick_votes
    where user_id = uid and pick_id in (
      select p.id from public.shared_picks p join public.shared_tickets t on t.id = p.ticket_id where t.group_id = p_group);
  delete from public.group_members where group_id = p_group and user_id = uid;

  if not exists (select 1 from public.group_members where group_id = p_group) then
    delete from public.groups where id = p_group;
  elsif not exists (select 1 from public.group_members where group_id = p_group and role = 'admin') then
    select user_id into heir from public.group_members where group_id = p_group order by joined_at limit 1;
    update public.group_members set role = 'admin' where group_id = p_group and user_id = heir;
  end if;
end;
$$;

revoke all on function public.leave_group(uuid) from public, anon;
grant execute on function public.leave_group(uuid) to authenticated;
