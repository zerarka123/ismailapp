-- 028: "الطقس البحري" + "مرسى بلس".
--
-- sea_cache           last Stormglass answer for each sea point (one row per port). Written and read only by the
--                     sea-forecast edge function (service role). Keeps the Stormglass bill small: one request per
--                     port every few hours, whatever the number of users.
-- plus_subscriptions  who has Marsa Plus and until when. Users read their own row; only the admin (and later the
--                     payment webhook, with the service role) writes it.
--
-- Adds only. Safe to run again. Run before deploying supabase/functions/sea-forecast.

create table if not exists public.sea_cache (
  port_id     smallint primary key,
  hours       jsonb not null,
  fetched_at  timestamptz not null,
  tides       jsonb not null default '[]'::jsonb,
  tides_at    timestamptz
);
alter table public.sea_cache enable row level security;   -- no policy: service role only

create table if not exists public.plus_subscriptions (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  plan        text not null default 'month' check (plan in ('month', 'year', 'gift')),
  source      text not null default 'admin' check (source in ('admin', 'google_play', 'local')),
  expires_at  timestamptz not null,
  note        text check (note is null or char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists plus_subscriptions_expires_idx on public.plus_subscriptions (expires_at);

drop trigger if exists plus_subscriptions_updated on public.plus_subscriptions;
create trigger plus_subscriptions_updated before update on public.plus_subscriptions
  for each row execute function public.set_updated_at();

alter table public.plus_subscriptions enable row level security;
drop policy if exists plus_read on public.plus_subscriptions;
create policy plus_read on public.plus_subscriptions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
grant select on public.plus_subscriptions to authenticated;

-- Is this user subscribed right now? (the edge function calls it with the service role)
create or replace function public.marsa_is_plus(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.plus_subscriptions s where s.user_id = uid and s.expires_at > now());
$$;
revoke all on function public.marsa_is_plus(uuid) from public, anon, authenticated;

-- Admin: give or extend Plus by N days (from today, or from the current end if still running). days <= 0 ends it.
create or replace function public.admin_grant_plus(target uuid, days integer, plan text default 'gift', note text default null)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  ends timestamptz;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if days is null or days > 3660 then raise exception 'bad_days'; end if;
  if days <= 0 then
    update public.plus_subscriptions set expires_at = now(), note = coalesce(admin_grant_plus.note, plus_subscriptions.note)
      where user_id = target;
    return now();
  end if;
  insert into public.plus_subscriptions as s (user_id, plan, source, expires_at, note)
    values (target, admin_grant_plus.plan, 'admin', now() + make_interval(days => days), admin_grant_plus.note)
  on conflict (user_id) do update
    set expires_at = greatest(s.expires_at, now()) + make_interval(days => days),
        plan = excluded.plan, source = 'admin', note = coalesce(excluded.note, s.note)
  returning expires_at into ends;
  return ends;
end;
$$;
revoke all on function public.admin_grant_plus(uuid, integer, text, text) from public, anon;
grant execute on function public.admin_grant_plus(uuid, integer, text, text) to authenticated;   -- admin check inside
