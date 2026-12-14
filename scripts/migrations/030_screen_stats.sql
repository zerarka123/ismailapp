-- Marsa — migration 030: who opens the weather screens. Run ONCE on the server (psql), after 029. Safe to re-run.
-- One row per device per day per screen (sea = weather screen, sea_map = the map, sea_day = a day's details).
-- No personal data: the device id is the same anonymous id as in app_activity_daily; the account is stored only
-- when the person is signed in, so the admin panel can tell visitors from members.
create table if not exists public.screen_visits (
  day       date not null,
  screen    text not null check (screen in ('sea', 'sea_map', 'sea_day')),
  device_id uuid not null,
  user_id   uuid references auth.users(id) on delete set null,
  views     int  not null default 1,
  primary key (day, screen, device_id)
);
create index if not exists screen_visits_day_idx on public.screen_visits (day);
alter table public.screen_visits enable row level security;
revoke all on public.screen_visits from anon, authenticated;

create or replace function public.track_screen(p_device uuid, p_screen text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if p_device is null or p_screen not in ('sea', 'sea_map', 'sea_day') then return; end if;
  insert into public.screen_visits (day, screen, device_id, user_id)
  values (public.marsa_today(), p_screen, p_device, auth.uid())
  on conflict (day, screen, device_id)
  do update set views = screen_visits.views + 1, user_id = coalesce(screen_visits.user_id, excluded.user_id);
  if random() < 0.01 then delete from public.screen_visits where day < public.marsa_today() - 120; end if;
exception when others then
  null; -- statistics never break the app
end $$;
revoke all on function public.track_screen(uuid, text) from public;
grant execute on function public.track_screen(uuid, text) to anon, authenticated;

-- Admin overview: people (devices) who opened the weather screens today / 7 days / 30 days, how many of them are
-- signed in, per screen, and a daily curve for the last 14 days.
create or replace function public.admin_screen_stats()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.marsa_today(); res json;
begin
  if not public.marsa_is_admin() then raise exception 'not_admin'; end if;
  select json_build_object(
    'since', (select min(day) from public.screen_visits),
    'weather', json_build_object(
      'today',  (select count(distinct device_id) from public.screen_visits where day = v_today),
      'd7',     (select count(distinct device_id) from public.screen_visits where day > v_today - 7),
      'd30',    (select count(distinct device_id) from public.screen_visits where day > v_today - 30),
      'users7', (select count(distinct user_id) from public.screen_visits where day > v_today - 7 and user_id is not null),
      'users30',(select count(distinct user_id) from public.screen_visits where day > v_today - 30 and user_id is not null),
      'opens7', (select coalesce(sum(views), 0) from public.screen_visits where day > v_today - 7),
      'active30', (select count(distinct device_id) from public.app_activity_daily where day > v_today - 30)
    ),
    'screens', (select coalesce(json_agg(x), '[]'::json) from (
      select screen, count(distinct device_id) filter (where day = v_today) as today,
             count(distinct device_id) filter (where day > v_today - 7) as d7,
             count(distinct device_id) as d30
        from public.screen_visits where day > v_today - 30 group by screen order by 4 desc) x),
    'daily', (select coalesce(json_agg(json_build_object('day', g.day, 'n', coalesce(c.n, 0)) order by g.day), '[]'::json)
                from generate_series(v_today - 13, v_today, interval '1 day') as g(day)
                left join (select day, count(distinct device_id) as n from public.screen_visits group by day) c on c.day = g.day::date)
  ) into res;
  return res;
end $$;
revoke all on function public.admin_screen_stats() from public, anon;
grant execute on function public.admin_screen_stats() to authenticated;
