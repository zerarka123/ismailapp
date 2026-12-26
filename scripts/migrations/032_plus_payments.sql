-- 032: "مرسى بلس" payments. Run ONCE on the server (psql / SQL editor), after 028. Adds only, safe to run again.
--
-- Two ways to pay (each one is switched on by the admin in the app: Admin -> Marsa Plus):
--   baridimob  the user sends the money with BaridiMob to Marsa's RIP, then submits the operation number + a photo of
--              the receipt. Algerie Poste gives no API for a personal CCP, so nobody can check that transfer by machine:
--              Plus opens AT ONCE for trial_hours (default 48), and the admin's "confirm" turns it into the paid period.
--              "Reject" closes it, and an account with a rejected payment gets no more instant opening.
--   chargily   Edahabia / CIB card on Chargily Pay. The signed webhook (function plus-webhook) opens the whole paid
--              period by itself, nobody has to do anything.
--
-- plus_settings  one row: prices, RIP, what is switched on. Nothing is for sale until the admin adds the RIP and turns it on.
-- plus_payments  every payment. Users read their own rows; nobody writes them directly, only the functions below.

create table if not exists public.plus_settings (
  id           smallint primary key default 1 check (id = 1),
  price_month  integer check (price_month between 50 and 1000000),   -- DZD, null = plan not sold
  price_year   integer check (price_year between 50 and 1000000),
  rip          text check (rip ~ '^[0-9]{20}$'),
  holder       text check (char_length(holder) <= 80),
  manual_on    boolean not null default false,
  card_on      boolean not null default false,
  trial_hours  smallint not null default 48 check (trial_hours between 0 and 168),
  updated_at   timestamptz not null default now()
);
-- starting prices: 1000 DZD a month, 10000 DZD a year (changed in the app; running this file again keeps the admin's prices)
insert into public.plus_settings (id, price_month, price_year) values (1, 1000, 10000) on conflict do nothing;
alter table public.plus_settings enable row level security;   -- no policy: read and written through the functions
revoke all on public.plus_settings from anon, authenticated;

create table if not exists public.plus_payments (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users(id) on delete set null,   -- the accounting row survives the account
  plan         text not null check (plan in ('month', 'year')),
  days         integer not null check (days > 0),
  amount       integer not null check (amount > 0),
  method       text not null check (method in ('baridimob', 'chargily')),
  status       text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'failed')),
  reference    text,          -- baridimob: operation number (letters and digits only, upper case)
  receipt_path text,          -- baridimob: file in the private bucket plus-receipts
  checkout_id  text unique,   -- chargily
  trial_until  timestamptz,   -- opened at once until then, while pending
  note         text check (char_length(note) <= 300),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid
);
-- one receipt = one payment, and one BaridiMob payment waiting per user
create unique index if not exists plus_payments_ref_idx on public.plus_payments (reference)
  where method = 'baridimob' and status in ('pending', 'confirmed');
create unique index if not exists plus_payments_one_pending_idx on public.plus_payments (user_id)
  where method = 'baridimob' and status = 'pending';
create index if not exists plus_payments_user_idx on public.plus_payments (user_id, created_at desc);
create index if not exists plus_payments_created_idx on public.plus_payments (created_at desc);
alter table public.plus_payments enable row level security;
revoke all on public.plus_payments from anon, authenticated;
grant select on public.plus_payments to authenticated;
drop policy if exists plus_payments_read on public.plus_payments;
create policy plus_payments_read on public.plus_payments for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

alter table public.plus_subscriptions drop constraint if exists plus_subscriptions_source_check;
alter table public.plus_subscriptions add constraint plus_subscriptions_source_check
  check (source in ('admin', 'google_play', 'local', 'baridimob', 'chargily'));

-- "Is this user on Plus right now?" now also counts a payment that waits for the admin (sea-forecast calls this)
create or replace function public.marsa_is_plus(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.plus_subscriptions s where s.user_id = uid and s.expires_at > now())
      or exists (select 1 from public.plus_payments p where p.user_id = uid and p.status = 'pending' and p.trial_until > now());
$$;
revoke all on function public.marsa_is_plus(uuid) from public, anon, authenticated;
grant execute on function public.marsa_is_plus(uuid) to service_role;

-- What is for sale. Visitors see the prices; the RIP is only for signed-in users.
create or replace function public.plus_offer()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'month', s.price_month, 'year', s.price_year,
    'manual', s.manual_on and s.rip is not null and s.holder is not null,
    'card', s.card_on,
    'trial_hours', s.trial_hours,
    'rip', case when auth.uid() is not null and s.manual_on then s.rip end,
    'holder', case when auth.uid() is not null and s.manual_on then s.holder end)
  from public.plus_settings s where s.id = 1;
$$;
revoke all on function public.plus_offer() from public;
grant execute on function public.plus_offer() to anon, authenticated;

-- My subscription and my last payment
create or replace function public.my_plus()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'active', public.marsa_is_plus(auth.uid()),
    'until', (select s.expires_at from public.plus_subscriptions s where s.user_id = auth.uid() and s.expires_at > now()),
    'payment', (select jsonb_build_object('status', p.status, 'method', p.method, 'plan', p.plan, 'amount', p.amount,
                       'reference', p.reference, 'trial_until', p.trial_until, 'note', p.note, 'created_at', p.created_at)
                  from public.plus_payments p
                 where p.user_id = auth.uid() and (p.method = 'baridimob' or p.status = 'confirmed')
                 order by p.created_at desc limit 1));
$$;
revoke all on function public.my_plus() from public, anon;
grant execute on function public.my_plus() to authenticated;

-- Marks a pending payment as paid and adds its days after the current end (or from now). Internal.
create or replace function public.marsa_plus_paid(p_id uuid, p_by uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  pay public.plus_payments;
  ends timestamptz;
begin
  update public.plus_payments set status = 'confirmed', trial_until = null, decided_at = now(), decided_by = p_by
   where id = p_id and status <> 'confirmed' returning * into pay;
  if not found or pay.user_id is null then return null; end if;
  insert into public.plus_subscriptions as s (user_id, plan, source, expires_at)
    values (pay.user_id, pay.plan, pay.method, now() + make_interval(days => pay.days))
  on conflict (user_id) do update
    set expires_at = greatest(s.expires_at, now()) + make_interval(days => pay.days), plan = excluded.plan, source = excluded.source
  returning expires_at into ends;
  insert into public.notifications (user_id, type, params, path)
    values (pay.user_id, 'plus_on', jsonb_build_object('until', to_char(ends at time zone 'Africa/Algiers', 'YYYY-MM-DD')), '/plus');
  return ends;
end $$;
revoke all on function public.marsa_plus_paid(uuid, uuid) from public, anon, authenticated;

-- The user sent the money with BaridiMob. Opens Plus at once for trial_hours and tells the admins.
create or replace function public.submit_plus_payment(p_plan text, p_reference text, p_receipt text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  cfg public.plus_settings;
  price integer;
  ref text := upper(regexp_replace(coalesce(p_reference, ''), '[^0-9A-Za-z]', '', 'g'));
  trial timestamptz;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into cfg from public.plus_settings where id = 1;
  price := case p_plan when 'month' then cfg.price_month when 'year' then cfg.price_year end;
  if not cfg.manual_on or cfg.rip is null or price is null then raise exception 'plus_closed'; end if;
  if char_length(ref) not between 4 and 40 then raise exception 'plus_bad_reference'; end if;
  if p_receipt is null or p_receipt not like uid::text || '/%'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'plus-receipts' and o.name = p_receipt) then
    raise exception 'plus_no_receipt';
  end if;
  perform pg_advisory_xact_lock(hashtext('plus_pay' || uid::text));
  if exists (select 1 from public.plus_payments where user_id = uid and method = 'baridimob' and status = 'pending') then
    raise exception 'plus_pending';
  end if;
  if (select count(*) from public.plus_payments where user_id = uid and status = 'rejected' and created_at > now() - interval '30 days') >= 3 then
    raise exception 'plus_too_many';
  end if;
  if exists (select 1 from public.plus_payments where method = 'baridimob' and reference = ref and status in ('pending', 'confirmed')) then
    raise exception 'plus_reference_used';
  end if;
  if cfg.trial_hours > 0 and not exists (select 1 from public.plus_payments where user_id = uid and status = 'rejected') then
    trial := now() + make_interval(hours => cfg.trial_hours);
  end if;
  insert into public.plus_payments (user_id, plan, days, amount, method, reference, receipt_path, trial_until)
    values (uid, p_plan, case p_plan when 'year' then 365 else 30 end, price, 'baridimob', ref, p_receipt, trial);
  insert into public.notifications (user_id, type, params, path)
    select a.id, 'plus_new', jsonb_build_object('name', coalesce(me.full_name, ''), 'amount', price::text), '/admin?tab=plus'
      from public.profiles a left join public.profiles me on me.id = uid where a.is_admin;
  return public.my_plus();
end $$;
revoke all on function public.submit_plus_payment(text, text, text) from public, anon;
grant execute on function public.submit_plus_payment(text, text, text) to authenticated;

-- Admin: the money arrived (p_ok) or not
create or replace function public.admin_review_plus_payment(p_id uuid, p_ok boolean, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  pay public.plus_payments;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  select * into pay from public.plus_payments where id = p_id for update;
  if not found or pay.method <> 'baridimob' or pay.status <> 'pending' then raise exception 'plus_already_done'; end if;
  if p_ok then
    perform public.marsa_plus_paid(p_id, auth.uid());
    return;
  end if;
  update public.plus_payments set status = 'rejected', trial_until = null, note = nullif(left(trim(p_note), 300), ''),
         decided_at = now(), decided_by = auth.uid() where id = p_id;
  if pay.user_id is not null then
    insert into public.notifications (user_id, type, params, path)
      values (pay.user_id, 'plus_rejected', jsonb_build_object('note', coalesce(nullif(left(trim(p_note), 300), ''), '')), '/plus');
  end if;
end $$;
revoke all on function public.admin_review_plus_payment(uuid, boolean, text) from public, anon;
grant execute on function public.admin_review_plus_payment(uuid, boolean, text) to authenticated;   -- admin check inside

-- Chargily webhook (service role only). Safe to receive twice: the second call changes nothing.
create or replace function public.plus_card_result(p_checkout text, p_paid boolean, p_amount integer)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  pay public.plus_payments;
begin
  select * into pay from public.plus_payments where checkout_id = p_checkout and method = 'chargily' for update;
  if not found then return 'unknown'; end if;
  if pay.status = 'confirmed' then return 'already'; end if;
  if not p_paid then
    update public.plus_payments set status = 'failed', decided_at = now() where id = pay.id;
    return 'failed';
  end if;
  if p_amount is distinct from pay.amount then return 'bad_amount'; end if;
  perform public.marsa_plus_paid(pay.id, null);
  return 'confirmed';
end $$;
revoke all on function public.plus_card_result(text, boolean, integer) from public, anon, authenticated;
grant execute on function public.plus_card_result(text, boolean, integer) to service_role;

-- Admin screen: who paid, what waits, the totals and the settings
create or replace function public.admin_plus_payments()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from public.plus_settings s where s.id = 1),
    'active', (select count(*) from public.plus_subscriptions where expires_at > now()),
    'month_total', (select coalesce(sum(amount), 0) from public.plus_payments where status = 'confirmed'
                     and decided_at >= (date_trunc('month', now() at time zone 'Africa/Algiers') at time zone 'Africa/Algiers')),
    'rows', (select coalesce(jsonb_agg(r order by (r.status = 'pending') desc, r.created_at desc), '[]'::jsonb) from (
       select p.id, p.plan, p.amount, p.method, p.status, p.reference, p.receipt_path, p.trial_until, p.note, p.created_at,
              f.full_name as name, f.phone, u.email, s.expires_at
         from public.plus_payments p
         left join public.profiles f on f.id = p.user_id
         left join auth.users u on u.id = p.user_id
         left join public.plus_subscriptions s on s.user_id = p.user_id
        where p.method = 'baridimob' or p.status = 'confirmed'
        order by (p.status = 'pending') desc, p.created_at desc limit 200) r));
end $$;
revoke all on function public.admin_plus_payments() from public, anon;
grant execute on function public.admin_plus_payments() to authenticated;

create or replace function public.admin_save_plus_settings(p_month integer, p_year integer, p_rip text, p_holder text,
  p_manual boolean, p_card boolean, p_trial_hours integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update public.plus_settings set price_month = p_month, price_year = p_year,
         rip = nullif(regexp_replace(coalesce(p_rip, ''), '\D', '', 'g'), ''), holder = nullif(trim(p_holder), ''),
         manual_on = p_manual, card_on = p_card, trial_hours = p_trial_hours, updated_at = now() where id = 1;
end $$;
revoke all on function public.admin_save_plus_settings(integer, integer, text, text, boolean, boolean, integer) from public, anon;
grant execute on function public.admin_save_plus_settings(integer, integer, text, text, boolean, boolean, integer) to authenticated;

-- Receipts: PRIVATE bucket. A user adds and reads only in his own folder; the admin reads all.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plus-receipts', 'plus-receipts', false, 5242880, array['image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists plus_receipts_insert on storage.objects;
create policy plus_receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'plus-receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists plus_receipts_read on storage.objects;
create policy plus_receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'plus-receipts' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));
drop policy if exists plus_receipts_delete on storage.objects;
create policy plus_receipts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'plus-receipts' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));

notify pgrst, 'reload schema';
