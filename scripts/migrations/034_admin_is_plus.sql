-- 034: admins see everything of Marsa Plus without a subscription. Run on the server after 032, safe to run again.
-- Used by my_plus(), sea-forecast and sea-grid. No subscription row is created and nothing changes for other users.
create or replace function public.marsa_is_plus(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.plus_subscriptions s where s.user_id = uid and s.expires_at > now())
      or exists (select 1 from public.plus_payments p where p.user_id = uid and p.status = 'pending' and p.trial_until > now())
      or exists (select 1 from public.profiles a where a.id = uid and a.is_admin);
$$;
revoke all on function public.marsa_is_plus(uuid) from public, anon, authenticated;
grant execute on function public.marsa_is_plus(uuid) to service_role;
