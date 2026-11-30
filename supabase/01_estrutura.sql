-- =====================================================================
-- App Grêmio · Estrutura do banco de dados (Supabase / Postgres)
-- Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode ser rodado mais de uma vez sem estragar nada.
-- =====================================================================

-- ---------- Fontes: os 20 sites e os 20 canais ----------
create table if not exists public.sources (
  id            text primary key,                 -- ex.: 'ge', 'bage'
  kind          text not null check (kind in ('site','canal')),
  name          text not null,
  rank          int  not null,                    -- posição no ranking (1 a 20)
  active        boolean not null default true,
  -- sites
  domain        text,                             -- ex.: 'ge.globo.com'
  feed_url      text,                             -- RSS próprio do site (opcional). Vazio = usa Google Notícias filtrado pelo domínio
  -- canais
  yt_query      text,                             -- nome usado para achar o canal no YouTube
  yt_channel_id text,                             -- preenchido automaticamente pelo coletor
  yt_subscribers bigint,                          -- atualizado pelo coletor (usado no ranking)
  gremio_only   boolean not null default false,   -- true = canal só fala de Grêmio (não precisa filtrar títulos)
  last_run_at   timestamptz,
  last_error    text
);

-- ---------- Itens coletados: notícias, vídeos e lives ----------
create table if not exists public.items (
  id            text primary key,                 -- id estável (url da notícia ou id do vídeo)
  source_id     text not null references public.sources(id) on delete cascade,
  kind          text not null check (kind in ('noticia','video','live')),
  title         text not null,
  url           text not null,
  image_url     text,
  summary       text,
  published_at  timestamptz not null,
  -- só para vídeos/lives
  yt_video_id   text,
  views         bigint,
  duration_s    int,
  live_status   text check (live_status in ('upcoming','live','none')),
  live_starts_at timestamptz,
  collected_at  timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists items_feed_idx  on public.items (kind, published_at desc);
create index if not exists items_src_idx   on public.items (source_id, published_at desc);
create index if not exists items_live_idx  on public.items (live_starts_at) where live_status in ('upcoming','live');

-- ---------- Jogos do Grêmio ----------
create table if not exists public.matches (
  id           bigint primary key,                -- id da partida na API de futebol
  competition  text not null,
  round        text,
  home_team    text not null,
  away_team    text not null,
  home_logo    text,
  away_logo    text,
  kickoff_at   timestamptz not null,
  venue        text,
  status       text not null,                     -- NS (não começou), 1H, HT, 2H, FT (encerrado) etc.
  home_goals   int,
  away_goals   int,
  updated_at   timestamptz not null default now()
);
create index if not exists matches_kickoff_idx on public.matches (kickoff_at);

-- ---------- Escolhas de cada usuário (5 sites + 5 canais) ----------
create table if not exists public.user_prefs (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  sites      text[] not null default '{}',
  channels   text[] not null default '{}',
  push_token text,                                -- token do celular para avisos (etapa 3)
  updated_at timestamptz not null default now(),
  constraint five_sites    check (cardinality(sites)    <= 5),
  constraint five_channels check (cardinality(channels) <= 5)
);

-- ---------- Quem pediu aviso de cada live ----------
create table if not exists public.live_reminders (
  user_id   uuid not null references auth.users(id) on delete cascade,
  item_id   text not null references public.items(id) on delete cascade,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create index if not exists live_reminders_item_idx on public.live_reminders (item_id);

-- =====================================================================
-- Segurança (RLS): qualquer pessoa logada LÊ fontes, itens e jogos;
-- cada usuário só vê e altera AS PRÓPRIAS escolhas e avisos.
-- Só o coletor (chave secreta "service_role") grava fontes, itens e jogos.
-- =====================================================================
alter table public.sources        enable row level security;
alter table public.items          enable row level security;
alter table public.matches        enable row level security;
alter table public.user_prefs     enable row level security;
alter table public.live_reminders enable row level security;

drop policy if exists "ler fontes"  on public.sources;
drop policy if exists "ler itens"   on public.items;
drop policy if exists "ler jogos"   on public.matches;
drop policy if exists "minhas prefs" on public.user_prefs;
drop policy if exists "meus avisos"  on public.live_reminders;

create policy "ler fontes" on public.sources for select to anon, authenticated using (active);
create policy "ler itens"  on public.items   for select to anon, authenticated using (true);
create policy "ler jogos"  on public.matches for select to anon, authenticated using (true);
create policy "minhas prefs" on public.user_prefs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "meus avisos" on public.live_reminders for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------- Feed pronto para o app: só as fontes que o usuário escolheu ----------
create or replace function public.meu_feed(p_kind text default null, p_limit int default 50)
returns setof public.items
language sql stable security invoker set search_path = public as $$
  select i.* from public.items i
  join public.user_prefs p on p.user_id = auth.uid()
  where i.source_id = any (p.sites || p.channels)
    and (p_kind is null or i.kind = p_kind)
    and not (i.kind = 'live' and i.live_status = 'none')
    -- live agendada que nunca começou (horário passou há mais de 6h) some do feed
    and not (i.live_status = 'upcoming' and i.live_starts_at < now() - interval '6 hours')
  order by coalesce(i.live_starts_at, i.published_at) desc
  limit p_limit;
$$;

-- Limpeza: notícias e vídeos com mais de 30 dias saem do banco
create or replace function public.limpar_itens_antigos() returns void
language sql set search_path = public as $$
  delete from public.items where published_at < now() - interval '30 days';
$$;
revoke execute on function public.limpar_itens_antigos() from public, anon, authenticated;
