-- Suppression de compte : les suppressions en cascade (tickets, sélections, messages)
-- et les mises à NULL (proposed_by, user_id des messages, copied_from…) se croisent.
-- On reporte la vérification des clés étrangères à la fin de la transaction,
-- quand toutes les cascades sont terminées.
do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl
    from pg_constraint c
    join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public' and not c.condeferrable
  loop
    execute format('alter table %s alter constraint %I deferrable initially deferred', r.tbl, r.conname);
  end loop;
end $$;
