-- 2026-12-11: live basketball/baseball scores.
-- Broadcast updates to the public sport fixture/score table as soon as the
-- existing sec-sport-sync importer writes them, the same way sec_games is
-- published for football. Picks, players and leagues are NOT published, and
-- the table's existing read-only RLS still applies to subscribers.
-- Not applied automatically: run it on the Gamedays project when ready. The
-- app keeps working without it (scores then refresh every 30 seconds).
do $$
begin
 if not exists(select 1 from pg_publication_tables
  where pubname='supabase_realtime' and schemaname='public' and tablename='sec_sport_games') then
  alter publication supabase_realtime add table public.sec_sport_games;
 end if;
end $$;
