-- Etapa 3: estádio, cidade, árbitro e resumo (gols, cartões, escalações) de cada jogo.
alter table public.matches
  add column if not exists city text,
  add column if not exists note text,
  add column if not exists referee text,
  add column if not exists details jsonb,
  add column if not exists details_at timestamptz;
