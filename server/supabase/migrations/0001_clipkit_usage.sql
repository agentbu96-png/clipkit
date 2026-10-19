-- How many write requests each YouTube account made today (for a fair daily limit).
create table if not exists public.clipkit_usage (
  user_sub text not null,
  day date not null default (now() at time zone 'utc')::date,
  count integer not null default 0,
  primary key (user_sub, day)
);
alter table public.clipkit_usage enable row level security; -- no public access; only the server key can touch it

-- Adds one to today's count and returns the new total, in a single safe step.
create or replace function public.clipkit_bump(p_sub text)
returns integer
language sql
security definer
set search_path = public
as $$
  insert into clipkit_usage (user_sub, day, count)
  values (p_sub, (now() at time zone 'utc')::date, 1)
  on conflict (user_sub, day) do update set count = clipkit_usage.count + 1
  returning count;
$$;
revoke all on function public.clipkit_bump(text) from public, anon, authenticated;
