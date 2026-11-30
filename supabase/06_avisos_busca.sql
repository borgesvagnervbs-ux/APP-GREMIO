-- =====================================================================
-- App Grêmio · Notificações, busca de fontes e jogo ao vivo (2026-11-30)
-- Já aplicado no projeto "GRÊMIO APP". Pode ser rodado de novo sem estragar nada.
-- =====================================================================
alter table public.sources add column if not exists custom boolean not null default false;   -- fonte achada pela busca do app
alter table public.sources add column if not exists created_at timestamptz not null default now();

-- avisos a enviar (notícia nova, vídeo novo, live, lances do jogo); "key" evita aviso repetido
create table if not exists public.alerts (
  id bigserial primary key, key text not null unique, kind text not null check (kind in ('noticia','video','live','jogo')),
  source_id text, match_id bigint, title text not null, body text, url text,
  created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists alerts_pend_idx on public.alerts (created_at) where sent_at is null;

-- aparelhos/navegadores que pediram notificações, com as fontes escolhidas
create table if not exists public.push_subs (
  id text primary key, kind text not null check (kind in ('web','expo')), endpoint text not null, p256dh text, auth text,
  sites text[] not null default '{}', channels text[] not null default '{}', opts jsonb not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());

-- resultados de buscas (economiza a cota do YouTube)
create table if not exists public.busca_cache (chave text primary key, resultado jsonb not null, criado_em timestamptz not null default now());

-- configurações só do servidor (ex.: chave privada das notificações 'vapid_private_jwk')
create table if not exists public.app_config (key text primary key, value text not null);

-- nenhuma regra de leitura: só o coletor (service_role) acessa estas tabelas
alter table public.alerts enable row level security;
alter table public.push_subs enable row level security;
alter table public.busca_cache enable row level security;
alter table public.app_config enable row level security;

-- jogo ao vivo: a cada minuto (o coletor só trabalha se houver jogo perto do horário)
-- select cron.schedule('jogo-ao-vivo', '* * * * *', $$ select net.http_post(
--   url := 'https://wdvsktovaklouzsfrwno.supabase.co/functions/v1/coletor?aovivo=1',
--   headers := jsonb_build_object('Content-Type','application/json','x-coletor-secret','<SENHA DO COLETOR>'),
--   body := '{}'::jsonb, timeout_milliseconds := 55000) $$);
