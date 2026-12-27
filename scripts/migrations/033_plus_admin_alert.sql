-- 033: the admin must never miss a Marsa Plus payment. Run ONCE on the server, after 032. Adds only, safe to run again.
--   * a BaridiMob payment that nobody confirmed rings the admins again every 12 hours (pg_cron, every hour)
--   * admin_test_push(): the "try it on my phone" button in Admin -> Marsa Plus

alter table public.plus_payments add column if not exists reminded_at timestamptz;

create or replace function public.marsa_plus_remind()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
  total integer;
begin
  update public.plus_payments set reminded_at = now()
   where method = 'baridimob' and status = 'pending' and user_id is not null
     and coalesce(reminded_at, created_at) < now() - interval '12 hours';
  get diagnostics n = row_count;
  if n = 0 then return 0; end if;
  select count(*) into total from public.plus_payments where method = 'baridimob' and status = 'pending' and user_id is not null;
  insert into public.notifications (user_id, type, params, path)
    select p.id, 'plus_wait', jsonb_build_object('n', total::text), '/admin?tab=plus' from public.profiles p where p.is_admin;
  return n;
end $$;
revoke all on function public.marsa_plus_remind() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('marsa-plus-remind', '7 * * * *', 'select public.marsa_plus_remind()');
  else
    raise notice 'pg_cron is not installed: no reminder, the first notification still works';
  end if;
end $$;

-- Sends a test notification to my own devices; returns how many devices are registered for my account
create or replace function public.admin_test_push()
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  insert into public.notifications (user_id, type, params, path)
    values (auth.uid(), 'plus_test', jsonb_build_object('at', to_char(now() at time zone 'Africa/Algiers', 'HH24:MI:SS')), '/admin?tab=plus');
  return (select count(*) from public.web_push_subscriptions w where w.user_id = auth.uid())
       + (select count(*) from public.push_tokens t where t.user_id = auth.uid());
end $$;
revoke all on function public.admin_test_push() from public, anon;
grant execute on function public.admin_test_push() to authenticated;

notify pgrst, 'reload schema';
