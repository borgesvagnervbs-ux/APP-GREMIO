-- =====================================================================
-- App Grêmio · Temporadas novas (2027) e sorteio dos grupos da Libertadores
-- SQL Editor > New query > cole tudo > Run. Pode rodar mais de uma vez (não apaga nada).
-- =====================================================================
-- ano de cada classificação (o app só mostra a classificação na temporada certa)
alter table public.standings        add column if not exists season int;
alter table public.standings_live   add column if not exists season int;
alter table public.standings_groups add column if not exists season int;

-- sorteios (ex.: grupos da Libertadores 2027): potes, grupos montados, linha do tempo e lives sugeridas
create table if not exists public.draws (
  id                text primary key,                 -- ex.: libertadores-2027-grupos
  competition       text not null,                    -- Libertadores
  season            int  not null,                    -- 2027
  stage             text not null default 'grupos',
  title             text not null,
  draw_at           timestamptz,                      -- horário do sorteio
  draw_at_confirmed boolean not null default false,   -- false = só a data é oficial
  place             text,
  status            text not null default 'previsto' check (status in ('previsto','ao_vivo','encerrado')),
  pots_status       text not null default 'projecao' check (pots_status in ('projecao','oficial')),
  pots              jsonb not null default '[]',      -- [{pot, teams:[{name,country,pot,note}]}]
  groups            jsonb not null default '{}',      -- {"A":[{name,country,pot}], ...}
  events            jsonb not null default '[]',      -- linha do tempo [{at,kind,text,team,grp,pot,gremio}]
  lives             jsonb not null default '[]',      -- lives do YouTube sobre o sorteio [{id,title,channel,status,thumb}]
  lives_at          timestamptz,
  source            text,                             -- de onde vieram os potes (projeção ou fonte oficial)
  source_url        text,
  auto              boolean not null default true,    -- false = o coletor não mexe (correção manual)
  updated_at        timestamptz not null default now()
);
alter table public.draws enable row level security;
do $$ begin if not exists (select 1 from pg_policies where tablename = 'draws' and policyname = 'ler sorteios') then
  create policy "ler sorteios" on public.draws for select to anon, authenticated using (true); end if; end $$;

-- Libertadores 2027: sorteio dos grupos em 17/03/2027 (Conmebol). Horário ainda não divulgado: 20h de Brasília,
-- como em 2026. Potes = projeção da imprensa até a Conmebol publicar o ranking (o coletor troca sozinho).
insert into public.draws (id, competition, season, stage, title, draw_at, draw_at_confirmed, place, pots_status, pots, source, source_url)
values ('libertadores-2027-grupos', 'Libertadores', 2027, 'grupos', 'Sorteio da fase de grupos', '2027-03-17T23:00:00Z', false,
  'Centro de Convenções da Conmebol, Luque (Paraguai)', 'projecao',
  '[{"pot":1,"teams":[{"name":"Palmeiras","country":"BRA","pot":1,"note":"campeão, vai para o A1"},{"name":"Flamengo","country":"BRA","pot":1},{"name":"Boca Juniors","country":"ARG","pot":1},{"name":"Peñarol","country":"URU","pot":1},{"name":"Fluminense","country":"BRA","pot":1},{"name":"Independiente del Valle","country":"ECU","pot":1},{"name":"Olimpia","country":"PAR","pot":1},{"name":"Grêmio","country":"BRA","pot":1,"note":"Pote 1 ou 2, depende do ranking"}]},
    {"pot":2,"teams":[{"name":"Bolívar","country":"BOL","pot":2},{"name":"Cruzeiro","country":"BRA","pot":2},{"name":"Colo-Colo","country":"CHI","pot":2},{"name":"Universitario","country":"PER","pot":2},{"name":"Junior","country":"COL","pot":2},{"name":"Rosario Central","country":"ARG","pot":2},{"name":"Universidad de Chile","country":"CHI","pot":2},{"name":"Alianza Lima","country":"PER","pot":2,"note":"ou Grêmio"}]},
    {"pot":3,"teams":[{"name":"Argentinos Juniors","country":"ARG","pot":3},{"name":"Always Ready","country":"BOL","pot":3},{"name":"Platense","country":"ARG","pot":3},{"name":"Bahia","country":"BRA","pot":3},{"name":"Liverpool","country":"URU","pot":3},{"name":"Deportivo Táchira","country":"VEN","pot":3,"note":"ou Carabobo"},{"name":"Campeão do Clausura","country":"COL","pot":3},{"name":"Independiente Rivadavia","country":"ARG","pot":3}]},
    {"pot":4,"teams":[{"name":"Nacional","country":"PAR","pot":4},{"name":"Macará","country":"ECU","pot":4},{"name":"Metropolitanos","country":"VEN","pot":4},{"name":"Belgrano","country":"ARG","pot":4},{"name":"Vencedor da fase prévia 1","country":null,"pot":4,"note":"Athletico-PR e Santos estão na pré"},{"name":"Vencedor da fase prévia 2","country":null,"pot":4},{"name":"Vencedor da fase prévia 3","country":null,"pot":4},{"name":"Vencedor da fase prévia 4","country":null,"pot":4}]}]'::jsonb,
  'Projeção do No Ataque (10/12/2026). Os potes oficiais saem com o ranking da Conmebol, em dezembro.',
  'https://noataque.com.br/futebol/libertadores-da-america/time/cruzeiro/noticia/2026/12/10/cruzeiro-esta-na-rota-de-grupo-da-morte-na-libertadores-aponta-projecao/')
on conflict (id) do nothing;
