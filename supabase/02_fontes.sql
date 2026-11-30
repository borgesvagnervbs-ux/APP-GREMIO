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
