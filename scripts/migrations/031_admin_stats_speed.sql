-- 031: admin stats timed out (over 8 s) once the activity table grew.
-- The retention and "at risk" counts searched the CTE copy `act` row by row (no index) for every user.
-- They now read public.app_activity_daily, which has an index on (user_id, day). Same results, nothing else changes.

create or replace function public.admin_app_stats(p_days int default 7)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  v_days  int  := least(greatest(coalesce(p_days, 7), 1), 365);
  v_today date := public.marsa_today();
  v_day0  timestamptz := (v_today::timestamp at time zone 'Africa/Algiers');  -- start of today in Algeria
  v_from  timestamptz := now() - make_interval(days => v_days);
  v_prev  timestamptz := now() - make_interval(days => 2 * v_days);
  res json;
begin
  if not public.marsa_is_admin() then raise exception 'not_admin'; end if;

  with
  act as (select * from public.app_activity_daily where day > v_today - 120),
  users as (select u.id, u.created_at, (u.created_at at time zone 'Africa/Algiers')::date as d from auth.users u),
  clicks as (select * from public.contact_clicks where created_at > v_prev),
  -- active days per signed-in user over the last 28 days
  reg as (select user_id, count(distinct day) as n from act where user_id is not null and day > v_today - 28 group by user_id),
  daily_act as (
    select day, count(*) as devices, count(distinct user_id) as users
      from act where day > v_today - 30 group by day),
  daily_new as (select d as day, count(*) as n from users where d > v_today - 30 group by d),
  daily_clicks as (
    select (created_at at time zone 'Africa/Algiers')::date as day, count(*) as n
      from public.contact_clicks where created_at > now() - interval '31 days' group by 1),
  cohorts as (
    select date_trunc('week', u.d)::date as wk, u.id, u.d from users u
     where u.d > v_today - 7 * 9
       and u.d >= coalesce((select min(day) from public.app_activity_daily), v_today)),
  cohort_stats as (
    select c.wk, count(*) as size,
      count(*) filter (where exists (select 1 from public.app_activity_daily a where a.user_id = c.id and a.day between c.d + 1 and c.d + 7))   as w1,
      count(*) filter (where exists (select 1 from public.app_activity_daily a where a.user_id = c.id and a.day between c.d + 8 and c.d + 14))  as w2,
      count(*) filter (where exists (select 1 from public.app_activity_daily a where a.user_id = c.id and a.day between c.d + 22 and c.d + 28))  as w4,
      count(*) filter (where exists (select 1 from public.contact_clicks k
                                      where k.user_id = c.id and k.created_at < (c.d + 8)::timestamp at time zone 'Africa/Algiers')) as activated
      from cohorts c group by c.wk),
  branch_views as (
    select branch, sum(views) as views, sum(user_views) as user_views
      from public.item_views where day > v_today - v_days group by branch)
  select json_build_object(
    'tracking_since', (select min(day) from public.app_activity_daily),
    'today', v_today,
    'users', json_build_object(
      'total',  (select count(*) from users),
      'new_today', (select count(*) from users where created_at >= v_day0),
      'new_7d', (select count(*) from users where created_at > now() - interval '7 days'),
      'new_30d', (select count(*) from users where created_at > now() - interval '30 days'),
      'never_seen', (select count(*) from users u where not exists (select 1 from public.user_last_seen s where s.user_id = u.id))),
    'active', json_build_object(
      'users_today',   (select count(distinct user_id) from act where day = v_today),
      'devices_today', (select count(*) from act where day = v_today),
      'users_24h',     (select count(distinct user_id) from act where last_at > now() - interval '24 hours'),
      'devices_24h',   (select count(distinct device_id) from act where last_at > now() - interval '24 hours'),
      'users_7d',      (select count(distinct user_id) from act where day > v_today - 7),
      'devices_7d',    (select count(distinct device_id) from act where day > v_today - 7),
      'users_30d',     (select count(distinct user_id) from act where day > v_today - 30),
      'devices_30d',   (select count(distinct device_id) from act where day > v_today - 30),
      'avg_dau_7d',    (select round(coalesce(sum(users), 0)::numeric / 7, 1) from daily_act where day > v_today - 7),
      'opens_7d',      (select coalesce(sum(opens), 0) from act where day > v_today - 7),
      'at_risk',       (select count(distinct a.user_id) from act a
                         where a.user_id is not null and a.day between v_today - 27 and v_today - 14
                           and not exists (select 1 from public.app_activity_daily b where b.user_id = a.user_id and b.day > v_today - 14))),
    'regularity', json_build_object(
      'd1',    (select count(*) from reg where n = 1),
      'd2_3',  (select count(*) from reg where n between 2 and 3),
      'd4_7',  (select count(*) from reg where n between 4 and 7),
      'd8_14', (select count(*) from reg where n between 8 and 14),
      'd15',   (select count(*) from reg where n >= 15)),
    'platforms', (select coalesce(json_object_agg(platform, n), '{}'::json)
                    from (select platform, count(distinct device_id) as n from act where day > v_today - 7 group by platform) p),
    'daily', (select coalesce(json_agg(json_build_object(
                  'day', g.day,
                  'devices', coalesce(a.devices, 0),
                  'users', coalesce(a.users, 0),
                  'new_users', coalesce(n.n, 0),
                  'contacts', coalesce(k.n, 0)) order by g.day), '[]'::json)
                from (select (v_today - i) as day from generate_series(0, 29) i) g
                left join daily_act a on a.day = g.day
                left join daily_new n on n.day = g.day
                left join daily_clicks k on k.day = g.day),
    'cohorts', (select coalesce(json_agg(json_build_object(
                  'week', wk, 'size', size, 'activated', activated,
                  'w1', case when v_today >= wk + 6 + 7  then w1 end,
                  'w2', case when v_today >= wk + 6 + 14 then w2 end,
                  'w4', case when v_today >= wk + 6 + 28 then w4 end) order by wk desc), '[]'::json)
                  from cohort_stats),
    'contacts', json_build_object(
      'days', v_days,
      'total',    (select count(*) from clicks where created_at > v_from),
      'calls',    (select count(*) from clicks where created_at > v_from and channel = 'call'),
      'whatsapp', (select count(*) from clicks where created_at > v_from and channel = 'whatsapp'),
      'users',    (select count(distinct user_id) from clicks where created_at > v_from),
      'prev_total', (select count(*) from clicks where created_at <= v_from),
      'by_branch', (select coalesce(json_agg(x order by x.total desc, x.branch), '[]'::json) from (
          select b.branch,
                 coalesce(k.calls, 0) as calls, coalesce(k.whatsapp, 0) as whatsapp, coalesce(k.total, 0) as total,
                 coalesce(k.users, 0) as users, coalesce(k.prev_total, 0) as prev_total,
                 coalesce(v.views, 0) as views, coalesce(v.user_views, 0) as user_views
            from (select gc.slug as branch from public.guide_categories gc where gc.slug <> 'naval_electrics'
                  union select unnest(array['market', 'fish_requests'])
                  union select distinct branch from clicks
                  union select branch from branch_views) b
            left join (select branch,
                              count(*) filter (where created_at > v_from and channel = 'call') as calls,
                              count(*) filter (where created_at > v_from and channel = 'whatsapp') as whatsapp,
                              count(*) filter (where created_at > v_from) as total,
                              count(distinct user_id) filter (where created_at > v_from) as users,
                              count(*) filter (where created_at <= v_from) as prev_total
                         from clicks group by branch) k on k.branch = b.branch
            left join branch_views v on v.branch = b.branch) x),
      'by_screen', (select coalesce(json_object_agg(screen, n), '{}'::json)
                      from (select screen, count(*) as n from clicks where created_at > v_from group by screen) s),
      'by_listing_kind', (select coalesce(json_object_agg(listing_kind, n), '{}'::json)
                      from (select listing_kind, count(*) as n from clicks
                             where created_at > v_from and branch = 'market' and listing_kind is not null group by listing_kind) s))
  ) into res;
  return res;
end $$;
revoke all on function public.admin_app_stats(int) from public, anon;
grant execute on function public.admin_app_stats(int) to authenticated;
