-- A null completion time denotes a round in progress. Existing results retain their timestamp.
alter table public.user_daily_attempts alter column completed_at drop not null;
