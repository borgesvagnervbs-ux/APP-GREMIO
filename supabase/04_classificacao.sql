-- =====================================================================
-- App Grêmio · Tabela de classificação do Brasileirão Série A
-- SQL Editor > New query > cole tudo > Run. Pode rodar mais de uma vez.
-- =====================================================================
create table if not exists public.standings (
  position      int primary key,          -- 1 a 20
  team_id       bigint not null,
  team          text not null,
  crest         text,
  played        int not null,
  won           int not null,
  draw          int not null,
  lost          int not null,
  points        int not null,
  goals_for     int not null,
  goals_against int not null,
  goal_diff     int not null,
  form          text,                      -- últimos jogos, ex.: "W,D,L"
  is_gremio     boolean not null default false,
  updated_at    timestamptz not null default now()
);
alter table public.standings enable row level security;
drop policy if exists "ler tabela" on public.standings;
create policy "ler tabela" on public.standings for select to anon, authenticated using (true);
