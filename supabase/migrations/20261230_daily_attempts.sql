-- The daily API writes the completed result using the service role.
create table if not exists public.user_daily_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  is_correct boolean not null,
  step smallint not null check (step between 1 and 5),
  score smallint not null check (score between 0 and 100),
  guesses jsonb not null default '[]'::jsonb,
  completed_at timestamptz not null default now(),
  primary key (user_id, date)
);

alter table public.user_daily_attempts enable row level security;
revoke all on public.user_daily_attempts from anon, authenticated;
grant select, insert, update on public.user_daily_attempts to service_role;
