-- App-pari : fonctions, déclencheurs, sécurité (RLS) et temps réel

-- ---------------------------------------------------------------------------
-- Fonctions d'aide pour les règles d'accès
-- ---------------------------------------------------------------------------
create or replace function public.is_member(gid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = gid and user_id = (select auth.uid())
  );
$$;

create or replace function public.shares_group(uid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select uid = (select auth.uid()) or exists (
    select 1
    from public.group_members a
    join public.group_members b on a.group_id = b.group_id
    where a.user_id = (select auth.uid()) and b.user_id = uid
  );
$$;

create or replace function public.ticket_group(tid uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$ select group_id from public.tickets where id = tid; $$;

create or replace function public.owns_ticket(tid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.tickets where id = tid and user_id = (select auth.uid()));
$$;

create or replace function public.collective_group(cid uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$ select group_id from public.collective_tickets where id = cid; $$;

-- ---------------------------------------------------------------------------
-- Création automatique du profil à l'inscription
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Parieur'), 30)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Le groupe d'un message est déduit du ticket ou du collectif
create or replace function public.set_message_group()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.ticket_id is not null then
    new.group_id := (select group_id from public.tickets where id = new.ticket_id);
  else
    new.group_id := (select group_id from public.collective_tickets where id = new.collective_id);
  end if;
  if new.group_id is null then
    raise exception 'Fil de discussion introuvable';
  end if;
  return new;
end;
$$;

create trigger messages_set_group
  before insert on public.messages
  for each row execute function public.set_message_group();

-- ---------------------------------------------------------------------------
-- Activation de la RLS partout
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.fixtures enable row level security;
alter table public.fixture_days enable row level security;
alter table public.match_insights enable row level security;
alter table public.collective_tickets enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_money enable row level security;
alter table public.selections enable row level security;
alter table public.collective_proposals enable row level security;
alter table public.collective_votes enable row level security;
alter table public.ticket_reactions enable row level security;
alter table public.ticket_follows enable row level security;
alter table public.messages enable row level security;
alter table public.poll_votes enable row level security;
alter table public.push_subscriptions enable row level security;
alter table private.config enable row level security;

-- Profils : visibles par les membres des mêmes groupes, modifiables par soi
create policy "profils visibles entre potes" on public.profiles
  for select to authenticated using (public.shares_group(id));
create policy "je modifie mon profil" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Groupes
create policy "groupes visibles par les membres" on public.groups
  for select to authenticated using (public.is_member(id));
create policy "admin renomme le groupe" on public.groups
  for update to authenticated
  using (exists (select 1 from public.group_members m where m.group_id = groups.id and m.user_id = (select auth.uid()) and m.role = 'admin'));

create policy "membres visibles par les membres" on public.group_members
  for select to authenticated using (public.is_member(group_id));
create policy "je quitte un groupe" on public.group_members
  for delete to authenticated using (user_id = (select auth.uid()));

-- Données foot : lecture seule pour les connectés
create policy "matchs lisibles" on public.fixtures for select to authenticated using (true);
create policy "analyses lisibles" on public.match_insights for select to authenticated using (true);

-- Tickets
create policy "tickets visibles par le groupe" on public.tickets
  for select to authenticated using (public.is_member(group_id));
create policy "je poste mes tickets" on public.tickets
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(group_id) and is_collective = false);
create policy "je modifie mes tickets" on public.tickets
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_member(group_id));
create policy "je supprime mes tickets" on public.tickets
  for delete to authenticated using (user_id = (select auth.uid()) and is_collective = false);

-- Montants : le propriétaire, ou le groupe si le ticket les affiche
create policy "montants visibles" on public.ticket_money
  for select to authenticated using (
    public.owns_ticket(ticket_id)
    or exists (
      select 1 from public.tickets t
      where t.id = ticket_id and t.stake_visible and public.is_member(t.group_id)
    )
  );
create policy "je saisis mes montants" on public.ticket_money
  for insert to authenticated with check (public.owns_ticket(ticket_id));
create policy "je corrige mes montants" on public.ticket_money
  for update to authenticated using (public.owns_ticket(ticket_id)) with check (public.owns_ticket(ticket_id));

-- Sélections
create policy "sélections visibles par le groupe" on public.selections
  for select to authenticated using (public.is_member(public.ticket_group(ticket_id)));
create policy "j'ajoute mes sélections" on public.selections
  for insert to authenticated with check (public.owns_ticket(ticket_id));
create policy "je modifie mes sélections" on public.selections
  for update to authenticated using (public.owns_ticket(ticket_id)) with check (public.owns_ticket(ticket_id));
create policy "je supprime mes sélections" on public.selections
  for delete to authenticated using (public.owns_ticket(ticket_id));

-- Collectifs
create policy "collectifs visibles" on public.collective_tickets
  for select to authenticated using (public.is_member(group_id));
create policy "je lance un collectif" on public.collective_tickets
  for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_member(group_id) and status = 'open' and master_ticket_id is null);
create policy "le créateur supprime son collectif ouvert" on public.collective_tickets
  for delete to authenticated using (created_by = (select auth.uid()) and status = 'open');

create policy "propositions visibles" on public.collective_proposals
  for select to authenticated using (public.is_member(public.collective_group(collective_id)));
create policy "je propose une sélection" on public.collective_proposals
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and accepted = false
    and exists (
      select 1 from public.collective_tickets c
      where c.id = collective_id and c.status = 'open' and c.deadline > now() and public.is_member(c.group_id)
    )
  );
create policy "je retire ma proposition" on public.collective_proposals
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.collective_tickets c where c.id = collective_id and c.status = 'open')
  );

create policy "votes visibles" on public.collective_votes
  for select to authenticated using (
    exists (select 1 from public.collective_proposals p where p.id = proposal_id
            and public.is_member(public.collective_group(p.collective_id)))
  );
create policy "je vote" on public.collective_votes
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.collective_proposals p
      join public.collective_tickets c on c.id = p.collective_id
      where p.id = proposal_id and c.status = 'open' and c.deadline > now() and public.is_member(c.group_id)
    )
  );
create policy "je retire mon vote" on public.collective_votes
  for delete to authenticated using (user_id = (select auth.uid()));

-- Réactions et « je suis / contre »
create policy "réactions visibles" on public.ticket_reactions
  for select to authenticated using (public.is_member(public.ticket_group(ticket_id)));
create policy "je réagis" on public.ticket_reactions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(public.ticket_group(ticket_id)));
create policy "je retire ma réaction" on public.ticket_reactions
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "avis visibles" on public.ticket_follows
  for select to authenticated using (public.is_member(public.ticket_group(ticket_id)));
create policy "je donne mon avis" on public.ticket_follows
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(public.ticket_group(ticket_id)));
create policy "je change d'avis" on public.ticket_follows
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "je retire mon avis" on public.ticket_follows
  for delete to authenticated using (user_id = (select auth.uid()));

-- Chat
create policy "messages visibles par le groupe" on public.messages
  for select to authenticated using (public.is_member(group_id));
create policy "j'écris dans le chat" on public.messages
  for insert to authenticated
  with check (user_id = (select auth.uid()) and kind in ('text', 'poll') and dedupe_key is null and public.is_member(group_id));
create policy "je supprime mes messages" on public.messages
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "votes de sondage visibles" on public.poll_votes
  for select to authenticated using (
    exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.group_id))
  );
create policy "je vote au sondage" on public.poll_votes
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.messages m where m.id = message_id and m.kind = 'poll' and public.is_member(m.group_id))
  );
create policy "je change mon vote" on public.poll_votes
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "je retire mon vote de sondage" on public.poll_votes
  for delete to authenticated using (user_id = (select auth.uid()));

-- Abonnements push : chacun gère les siens
create policy "mes abonnements push" on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Fonctions appelées par l'app (RPC)
-- ---------------------------------------------------------------------------
create or replace function public.create_group(p_name text)
returns public.groups
language plpgsql security definer set search_path = ''
as $$
declare g public.groups;
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  insert into public.groups (name, created_by) values (trim(p_name), (select auth.uid())) returning * into g;
  insert into public.group_members (group_id, user_id, role) values (g.id, (select auth.uid()), 'admin');
  return g;
end;
$$;

create or replace function public.join_group(p_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare gid uuid;
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  select id into gid from public.groups where invite_code = upper(trim(p_code));
  if gid is null then raise exception 'Code d''invitation inconnu'; end if;
  insert into public.group_members (group_id, user_id) values (gid, (select auth.uid()))
  on conflict do nothing;
  return gid;
end;
$$;

-- Verrouille un collectif : retient les sélections et crée le ticket « maître »
create or replace function public.lock_collective(p_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  c public.collective_tickets;
  master uuid;
  total numeric := 1;
  n int;
begin
  select * into c from public.collective_tickets where id = p_id for update;
  if c.id is null then raise exception 'Collectif introuvable'; end if;
  if c.status <> 'open' then return c.master_ticket_id; end if;
  -- appel depuis l'app : seul le créateur peut verrouiller avant la date limite
  if (select auth.uid()) is not null and (select auth.uid()) <> c.created_by then
    raise exception 'Seul le créateur peut verrouiller ce collectif';
  end if;

  if c.mode = 'one_each' then
    update public.collective_proposals p set accepted = true
    where p.id in (
      select distinct on (user_id) id from public.collective_proposals
      where collective_id = p_id order by user_id, created_at
    );
  else
    update public.collective_proposals p set accepted = true
    where p.id in (
      select p2.id from public.collective_proposals p2
      left join public.collective_votes v on v.proposal_id = p2.id
      where p2.collective_id = p_id
      group by p2.id, p2.created_at
      order by count(v.user_id) desc, p2.created_at
      limit c.max_selections
    );
  end if;

  select count(*), coalesce(exp(sum(ln(coalesce(odds, 1)))), 1)
    into n, total
  from public.collective_proposals where collective_id = p_id and accepted;

  if n = 0 then
    update public.collective_tickets set status = 'locked' where id = p_id;
    return null;
  end if;

  insert into public.tickets (group_id, user_id, kind, total_odds, collective_id, is_collective, comment)
  values (c.group_id, c.created_by, case when n > 1 then 'combine' else 'simple' end,
          round(total, 2), c.id, true, c.title)
  returning id into master;

  insert into public.selections (ticket_id, position, sport, competition, event_label, fixture_id, kickoff,
                                 market, pick, line, label, odds, proposed_by)
  select master, row_number() over (order by kickoff nulls last, created_at), sport, competition, event_label,
         fixture_id, kickoff, market, pick, line, label, odds, user_id
  from public.collective_proposals where collective_id = p_id and accepted;

  update public.collective_tickets set status = 'locked', master_ticket_id = master where id = p_id;
  return master;
end;
$$;

-- Verrouille tous les collectifs dont la date limite est passée (appelé par le cron)
create or replace function public.auto_lock_collectives()
returns int
language plpgsql security definer set search_path = ''
as $$
declare r record; n int := 0;
begin
  for r in select id from public.collective_tickets where status = 'open' and deadline <= now() loop
    perform public.lock_collective(r.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- « Je le joue aussi » : copie un ticket (ou un collectif verrouillé) dans mes paris
create or replace function public.play_ticket(p_ticket uuid, p_stake numeric default null, p_bookmaker text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  src public.tickets;
  root uuid;
  new_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  select * into src from public.tickets where id = p_ticket;
  if src.id is null or not public.is_member(src.group_id) then raise exception 'Ticket introuvable'; end if;
  root := coalesce(src.copied_from, src.id);
  if not exists (select 1 from public.tickets where id = root and is_collective)
     and (select user_id from public.tickets where id = root) = (select auth.uid()) then
    raise exception 'C''est déjà ton ticket';
  end if;

  select id into new_id from public.tickets where copied_from = root and user_id = (select auth.uid());
  if new_id is not null then return new_id; end if;

  insert into public.tickets (group_id, user_id, bookmaker, kind, total_odds, stake_visible, copied_from, collective_id)
  select group_id, (select auth.uid()), coalesce(p_bookmaker, bookmaker), kind, total_odds,
         coalesce((select show_stakes from public.profiles where id = (select auth.uid())), false),
         root, collective_id
  from public.tickets where id = root
  returning id into new_id;

  insert into public.selections (ticket_id, position, sport, competition, event_label, fixture_id, kickoff,
                                 market, pick, line, label, odds, status, live_state, settled_by, proposed_by)
  select new_id, position, sport, competition, event_label, fixture_id, kickoff,
         market, pick, line, label, odds, status, live_state, settled_by, proposed_by
  from public.selections where ticket_id = root;

  insert into public.ticket_money (ticket_id, stake) values (new_id, p_stake);
  return new_id;
end;
$$;

-- Clôture manuelle d'un ticket (sports non suivis, cash out, systèmes…)
create or replace function public.settle_ticket(p_ticket uuid, p_status text, p_cashout numeric default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare t public.tickets; m public.ticket_money;
begin
  select * into t from public.tickets where id = p_ticket;
  if t.id is null or t.user_id <> (select auth.uid()) or t.is_collective then
    raise exception 'Ticket introuvable';
  end if;
  if p_status not in ('pending', 'won', 'lost', 'void', 'cashout') then raise exception 'Statut invalide'; end if;

  update public.tickets
  set status = p_status, settled_at = case when p_status = 'pending' then null else now() end
  where id = p_ticket;

  select * into m from public.ticket_money where ticket_id = p_ticket;
  if m.ticket_id is null then
    insert into public.ticket_money (ticket_id) values (p_ticket) returning * into m;
  end if;
  update public.ticket_money set
    cashout_amount = case when p_status = 'cashout' then p_cashout else null end,
    payout = case p_status
      when 'won' then round(m.stake * coalesce(t.total_odds, 1), 2)
      when 'lost' then 0
      when 'void' then m.stake
      when 'cashout' then p_cashout
      else null end
  where ticket_id = p_ticket;
end;
$$;

-- Classement du groupe (les ratios sont publics, les montants seulement si le membre les montre)
create or replace function public.group_stats(p_group uuid)
returns table (
  user_id uuid,
  display_name text,
  avatar_emoji text,
  tickets_settled int,
  tickets_won int,
  tickets_lost int,
  tickets_pending int,
  win_rate numeric,
  roi numeric,
  profit numeric,
  best_odds_won numeric,
  times_copied int,
  copies_won int,
  copies_settled int
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_member(p_group) then raise exception 'Accès refusé'; end if;
  return query
  with t as (
    select tk.*, m.stake, m.payout
    from public.tickets tk
    left join public.ticket_money m on m.ticket_id = tk.id
    where tk.group_id = p_group and not tk.is_collective
  ),
  per_user as (
    select
      t.user_id,
      count(*) filter (where t.status <> 'pending')::int as settled,
      count(*) filter (where t.status in ('won', 'cashout'))::int as won,
      count(*) filter (where t.status = 'lost')::int as lost,
      count(*) filter (where t.status = 'pending')::int as pending,
      sum(t.stake) filter (where t.status <> 'pending' and t.stake > 0 and t.payout is not null) as staked,
      sum(t.payout - t.stake) filter (where t.status <> 'pending' and t.stake > 0 and t.payout is not null) as net,
      max(t.total_odds) filter (where t.status = 'won') as best
    from t group by t.user_id
  ),
  copies as (
    select orig.user_id,
      count(*)::int as n,
      count(*) filter (where c.status = 'won')::int as won,
      count(*) filter (where c.status <> 'pending')::int as settled
    from public.tickets c
    join public.tickets orig on orig.id = c.copied_from
    where c.group_id = p_group and not orig.is_collective
    group by orig.user_id
  )
  select
    gm.user_id, p.display_name, p.avatar_emoji,
    coalesce(u.settled, 0), coalesce(u.won, 0), coalesce(u.lost, 0), coalesce(u.pending, 0),
    case when coalesce(u.settled, 0) > 0 then round(u.won::numeric / u.settled, 3) end,
    case when u.staked > 0 then round(u.net / u.staked, 3) end,
    case when p.show_stakes or gm.user_id = (select auth.uid()) then round(u.net, 2) end,
    u.best,
    coalesce(cp.n, 0), coalesce(cp.won, 0), coalesce(cp.settled, 0)
  from public.group_members gm
  join public.profiles p on p.id = gm.user_id
  left join per_user u on u.user_id = gm.user_id
  left join copies cp on cp.user_id = gm.user_id
  where gm.group_id = p_group;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fonctions réservées au serveur (clé service_role)
-- ---------------------------------------------------------------------------
create or replace function public.server_get_config(p_key text)
returns text
language sql stable security definer set search_path = ''
as $$ select value from private.config where key = p_key; $$;

create or replace function public.server_set_config(p_key text, p_value text)
returns text
language sql security definer set search_path = ''
as $$
  insert into private.config (key, value) values (p_key, p_value)
  on conflict (key) do nothing;
  select value from private.config where key = p_key;
$$;

-- Matchs à rafraîchir : sélections en attente sur un match en cours ou terminé récemment
create or replace function public.server_fixtures_to_sync()
returns table (fixture_id bigint)
language sql stable security definer set search_path = ''
as $$
  select distinct f.id
  from public.selections s
  join public.fixtures f on f.id = s.fixture_id
  where s.status = 'pending'
    and f.status not in ('FT', 'AET', 'PEN', 'CANC', 'ABD', 'AWD', 'WO')
    and f.kickoff <= now() + interval '5 minutes'
    and f.kickoff >= now() - interval '2 days'
    and (f.kickoff >= now() - interval '4 hours' or f.updated_at < now() - interval '20 minutes');
$$;

revoke execute on function public.server_get_config(text) from public, anon, authenticated;
revoke execute on function public.server_set_config(text, text) from public, anon, authenticated;
revoke execute on function public.server_fixtures_to_sync() from public, anon, authenticated;
revoke execute on function public.auto_lock_collectives() from public, anon, authenticated;
grant execute on function public.server_get_config(text) to service_role;
grant execute on function public.server_set_config(text, text) to service_role;
grant execute on function public.server_fixtures_to_sync() to service_role;
grant execute on function public.auto_lock_collectives() to service_role;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_message_group() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Temps réel
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.tickets, public.selections, public.fixtures, public.messages,
  public.ticket_reactions, public.ticket_follows, public.poll_votes,
  public.collective_tickets, public.collective_proposals, public.collective_votes;
