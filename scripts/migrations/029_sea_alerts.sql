-- Marsa — migration 029: sea danger alerts. Run ONCE on the server (psql), after 028. Safe to re-run.
-- The sea-alert function (run every 3 hours by a cron on the server) finds the ports where the sea is dangerous
-- today or tomorrow and calls marsa_sea_alert() ONCE per port and day. The people notified are the users who live in
-- that coastal wilaya (profile) or chose it in their notification settings, and who have notifications turned on.
-- The rows go into public.notifications, so the bell list, the push job and the webhook work exactly like for ads.
create table if not exists public.sea_alert_log (
  port_id int not null,
  day date not null,
  wave numeric,
  wind int,
  sent_to int not null default 0,
  created_at timestamptz not null default now(),
  primary key (port_id, day)
);
alter table public.sea_alert_log enable row level security; -- only the function / this procedure use it
revoke all on public.sea_alert_log from anon, authenticated;

create or replace function public.marsa_sea_alert(p_port int, p_day date, p_when text, p_port_ar text, p_port_fr text, p_wave numeric, p_wind int)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into public.sea_alert_log (port_id, day, wave, wind) values (p_port, p_day, p_wave, p_wind) on conflict do nothing;
  if not found then return 0; end if; -- already sent for this port and day
  insert into public.notifications (user_id, type, params, path)
  select u.id, 'sea_alert',
         jsonb_build_object('port_ar', p_port_ar, 'port_fr', p_port_fr, 'when', p_when, 'wave', p_wave::text, 'wind', p_wind::text), '/sea'
    from (
      select p.id from public.profiles p
       where p.wilaya_id = p_port
         and coalesce((select np.enabled from public.notification_prefs np where np.user_id = p.id), true)
      union
      select np.user_id from public.notification_prefs np where np.enabled and np.wilaya_id = p_port
    ) u
   limit 5000;
  get diagnostics v_n = row_count;
  update public.sea_alert_log set sent_to = v_n where port_id = p_port and day = p_day;
  delete from public.sea_alert_log where day < current_date - 14;
  return v_n;
end $$;
revoke all on function public.marsa_sea_alert(int, date, text, text, text, numeric, int) from public, anon, authenticated;
grant execute on function public.marsa_sea_alert(int, date, text, text, text, numeric, int) to service_role;
