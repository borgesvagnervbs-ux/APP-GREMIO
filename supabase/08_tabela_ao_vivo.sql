-- =====================================================================
-- App Grêmio · Tabela do Brasileirão AO VIVO e comentários na timeline
-- SQL Editor > New query > cole tudo > Run. Pode rodar mais de uma vez.
-- =====================================================================
-- jogos do dia do Brasileirão (ESPN), com quantos jogos cada time tinha na tabela oficial antes de começar
create table if not exists public.br_round (
  id          bigint primary key,           -- id do jogo na ESPN
  kickoff_at  timestamptz not null,
  status      text not null,
  home_name   text not null,
  away_name   text not null,
  home_fd     bigint,                       -- time na tabela oficial (football-data)
  away_fd     bigint,
  home_before int,
  away_before int,
  home_goals  int,
  away_goals  int,
  clock       text,
  updated_at  timestamptz not null default now()
);
alter table public.br_round enable row level security;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'br_round' and policyname = 'ler jogos do dia') then
  create policy "ler jogos do dia" on public.br_round for select to anon, authenticated using (true); end if; end $$;

-- tabela ao vivo: a oficial + os placares que ela ainda não contou
create table if not exists public.standings_live (like public.standings including defaults);
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.standings_live'::regclass and contype = 'p') then
    alter table public.standings_live add primary key (position);
  end if;
end $$;
alter table public.standings_live add column if not exists prev_position int;   -- posição na tabela oficial
alter table public.standings_live add column if not exists live boolean not null default false;  -- jogando agora
alter table public.standings_live add column if not exists playing text;        -- ex.: "1 x 0 Mirassol · 67'"
alter table public.standings_live add column if not exists espn_name text;
alter table public.standings_live enable row level security;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'standings_live' and policyname = 'ler tabela ao vivo') then
  create policy "ler tabela ao vivo" on public.standings_live for select to anon, authenticated using (true); end if; end $$;

-- comentários automáticos na timeline do jogo (impacto na tabela)
create table if not exists public.match_notes (
  id         bigserial primary key,
  key        text not null unique,
  match_id   bigint not null,
  min        text,
  goal       int,           -- comentário do n-ésimo gol do jogo (aparece logo depois dele)
  text       text,          -- vazio = só o estado inicial (não aparece)
  state      jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists match_notes_match on public.match_notes (match_id, created_at);
alter table public.match_notes enable row level security;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'match_notes' and policyname = 'ler comentarios') then
  create policy "ler comentarios" on public.match_notes for select to anon, authenticated using (true); end if; end $$;
