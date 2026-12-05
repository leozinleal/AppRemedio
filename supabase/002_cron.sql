-- Agenda a verificação de remédios a cada minuto.
-- ANTES de rodar, troque:
--   SEU-PROJETO  -> o "Project ref" do seu Supabase (Settings > General)
--   SUA-SENHA    -> o mesmo valor que você colocou em CRON_SECRET

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'lembrete-remedios',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://SEU-PROJETO.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer SUA-SENHA'
    ),
    body := '{}'::jsonb
  );
  $$
);

-- Para desligar no futuro:
-- select cron.unschedule('lembrete-remedios');
