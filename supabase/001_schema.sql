-- Lembrete de Remédios — estrutura do banco (rodar no SQL Editor do Supabase)

create table if not exists public.meds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  dose text,
  times text[] not null,                         -- ex.: {'08:00','20:00'}
  days int[] not null default '{0,1,2,3,4,5,6}', -- 0 = domingo ... 6 = sábado
  start_date date not null default (now() at time zone 'America/Sao_Paulo')::date,
  end_date date,                                 -- vazio = uso contínuo
  created_at timestamptz not null default now()
);

create table if not exists public.doses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  med_id uuid not null references public.meds on delete cascade,
  day date not null,
  time text not null,
  taken_at timestamptz not null default now(),
  unique (med_id, day, time)
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Usada só pelo servidor, para não mandar o mesmo aviso duas vezes
create table if not exists public.notification_log (
  med_id uuid not null references public.meds on delete cascade,
  day date not null,
  time text not null,
  kind text not null,
  sent_at timestamptz not null default now(),
  primary key (med_id, day, time, kind)
);

alter table public.meds enable row level security;
alter table public.doses enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_log enable row level security; -- sem políticas: só o servidor acessa

create policy "meds: dona" on public.meds
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "doses: dona" on public.doses
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "push: dona" on public.push_subscriptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Permissões (projetos novos do Supabase não liberam as tabelas automaticamente)
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete
  on public.meds, public.doses, public.push_subscriptions
  to authenticated;
grant all on all tables in schema public to service_role;
