-- =====================================================================
-- App Grêmio · Agendamento: roda o coletor sozinho a cada 10 minutos
-- ANTES de rodar, troque as 2 partes marcadas:
--   SEU-PROJETO  -> o código do seu projeto (Settings > General > Project ID)
--   SUA-SENHA    -> a mesma senha que você salvou no segredo COLETOR_SECRET
-- Depois: SQL Editor > New query > cole > Run.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- remove um agendamento antigo com o mesmo nome (se existir) e cria de novo
select cron.unschedule(jobid) from cron.job where jobname = 'coletor-app-gremio';

select cron.schedule(
  'coletor-app-gremio',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := 'https://SEU-PROJETO.supabase.co/functions/v1/coletor',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-coletor-secret', 'SUA-SENHA'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Para conferir se está rodando (depois de uns 20 minutos):
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--   select kind, count(*) from public.items group by kind;
-- Para parar o coletor:
--   select cron.unschedule('coletor-app-gremio');
