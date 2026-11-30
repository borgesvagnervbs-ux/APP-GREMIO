-- App Grêmio · INSTALAÇÃO COMPLETA DO BANCO (estrutura + 40 fontes)
-- Supabase > SQL Editor > New query > cole tudo > Run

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

-- =====================================================================
-- App Grêmio · Cadastro inicial dos 20 sites e 20 canais
-- Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
-- Rodar de novo atualiza nomes e posições sem duplicar.
--
-- Sites: ranking inicial escolhido à mão (não existe API gratuita de "mais buscados").
-- Canais: o coletor encontra cada canal no YouTube, lê o número de inscritos
--         e reordena o ranking dos canais sozinho.
-- Para trocar uma fonte: edite a linha aqui (ou direto em Table Editor > sources).
-- =====================================================================

insert into public.sources (id, kind, name, rank, domain, feed_url) values
  ('ge',         'site', 'ge.globo',               1, 'ge.globo.com',              'https://ge.globo.com/rss/ge/futebol/times/gremio/'),
  ('gzh',        'site', 'GZH',                    2, 'gauchazh.clicrbs.com.br',   null),
  ('oficial',    'site', 'Site oficial do Grêmio', 3, 'gremio.net',                null),
  ('cpovo',      'site', 'Correio do Povo',        4, 'correiodopovo.com.br',      null),
  ('guaiba',     'site', 'Rádio Guaíba',           5, 'guaiba.com.br',             null),
  ('torcedores', 'site', 'Torcedores.com',         6, 'torcedores.com',            null),
  ('bandrs',     'site', 'Band RS',                7, 'band.com.br',               null),
  ('jc',         'site', 'Jornal do Comércio',     8, 'jornaldocomercio.com',      null),
  ('osul',       'site', 'O Sul',                  9, 'osul.com.br',               null),
  ('lance',      'site', 'Lance!',                10, 'lance.com.br',              null),
  ('espn',       'site', 'ESPN',                  11, 'espn.com.br',               null),
  ('uol',        'site', 'UOL Esporte',           12, 'uol.com.br',                null),
  ('terra',      'site', 'Terra Esportes',        13, 'terra.com.br',              null),
  ('placar',     'site', 'Placar',                14, 'placar.abril.com.br',       null),
  ('gazeta',     'site', 'Gazeta Esportiva',      15, 'gazetaesportiva.com',       null),
  ('cnn',        'site', 'CNN Esportes',          16, 'cnnbrasil.com.br',          null),
  ('folha',      'site', 'Folha Esporte',         17, 'folha.uol.com.br',          null),
  ('estadao',    'site', 'Estadão Esportes',      18, 'estadao.com.br',            null),
  ('goal',       'site', 'Goal Brasil',           19, 'goal.com',                  null),
  ('trivela',    'site', 'Trivela',               20, 'trivela.com.br',            null)
on conflict (id) do update set name = excluded.name, rank = excluded.rank, domain = excluded.domain, feed_url = coalesce(excluded.feed_url, public.sources.feed_url);

insert into public.sources (id, kind, name, rank, yt_query, gremio_only) values
  ('bage',       'canal', 'Bagé TV',            1, 'Bagé TV Grêmio',        true),
  ('ccd',        'canal', 'CCD',                2, 'CCD Grêmio',            true),
  ('careca',     'canal', 'Careca de Saber',    3, 'Careca de Saber Grêmio', true),
  ('gremiotv',   'canal', 'GrêmioTV (oficial)', 4, 'GrêmioTV oficial',      true),
  ('c_ge',       'canal', 'ge',                 5, 'ge globo esporte',      false),
  ('c_gzh',      'canal', 'GZH',                6, 'GZH gauchazh',          false),
  ('c_guaiba',   'canal', 'Rádio Guaíba',       7, 'Rádio Guaíba',          false),
  -- Rádio Gaúcha removida: o YouTube dela é o mesmo canal da GZH
  ('c_band',     'canal', 'Band RS',            9, 'Band RS',               false),
  ('c_cpovo',    'canal', 'Correio do Povo',   10, 'Correio do Povo',       false),
  ('c_espn',     'canal', 'ESPN Brasil',       11, 'ESPN Brasil',           false),
  ('c_tnt',      'canal', 'TNT Sports Brasil', 12, 'TNT Sports Brasil',     false),
  ('c_sportv',   'canal', 'sportv',            13, 'sportv',                false),
  ('c_caze',     'canal', 'CazéTV',            14, 'CazéTV',                false),
  ('c_jp',       'canal', 'Jovem Pan Esportes',15, 'Jovem Pan Esportes',    false),
  ('c_bands',    'canal', 'BandSports',        16, 'BandSports',            false),
  ('c_lance',    'canal', 'Lance!',            17, 'Lance! TV',             false),
  ('c_uol',      'canal', 'UOL Esporte',       18, 'UOL Esporte',           false),
  ('c_premiere', 'canal', 'Premiere',          19, 'Canal Premiere',        false),
  ('c_desimp',   'canal', 'Desimpedidos',      20, 'Desimpedidos',          false)
on conflict (id) do update set name = excluded.name, yt_query = excluded.yt_query, gremio_only = excluded.gremio_only;
