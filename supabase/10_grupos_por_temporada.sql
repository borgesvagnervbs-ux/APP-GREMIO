-- =====================================================================
-- App Grêmio · Classificação por temporada (ex.: Gauchão 2026 e Gauchão 2027 ao mesmo tempo)
-- SQL Editor > New query > cole tudo > Run. Não apaga dados: só troca a chave da tabela.
-- =====================================================================
update public.standings_groups set season = 2026 where season is null;
alter table public.standings_groups alter column season set default (extract(year from now()))::int;
alter table public.standings_groups alter column season set not null;
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'standings_groups_pkey'
             and pg_get_constraintdef(oid) not like '%season%') then
    alter table public.standings_groups drop constraint standings_groups_pkey;
    alter table public.standings_groups add primary key (competition, season, grp, position);
  end if;
end $$;
