-- 035: promo codes for Marsa Plus ("مرسى إيكيب"). Run ONCE on the server, after 032 and before the new front end.
-- One pack = 10 people, 30 days each, 1500 DZD, for a shop or a group of fishermen. Everyone enters the same code in
-- his own Marsa account. Two ways to get a code:
--   * in the app: /plus -> "pack", pay with BaridiMob, send the receipt. The admin confirms it like any Plus payment
--     (plus_payments, plan 'pack') and the code is created by itself. A group's buyer gets his own 30 days at once.
--     Only the buyer sees that code, in his own account: not in the admin's list, not in the notification.
--   * by hand: Admin -> Marsa Plus -> add a shop or group.
-- One gift per account and per device, only for people who never had Plus. Seats can be activated for 60 days.
--
-- promo_buyers      the shop or group, and its code      promo_packs      each paid pack: seats, used, price
-- promo_uses        who used a code (one row for life)   promo_attempts   wrong codes, 10 an hour per account
-- Nobody reads or writes these tables directly, only the functions below.

begin;

alter table public.plus_subscriptions drop constraint if exists plus_subscriptions_source_check;
alter table public.plus_subscriptions add constraint plus_subscriptions_source_check
  check (source in ('admin', 'google_play', 'local', 'baridimob', 'chargily', 'promo'));

-- a pack is paid like a subscription: same receipts, same reminder, same screen for the admin
alter table public.plus_settings add column if not exists price_pack integer default 1500 check (price_pack between 50 and 1000000);
alter table public.plus_payments drop constraint if exists plus_payments_plan_check;
alter table public.plus_payments add constraint plus_payments_plan_check check (plan in ('month', 'year', 'pack'));
alter table public.plus_payments add column if not exists pack jsonb;   -- { name, kind, phone } when plan = 'pack'

create table public.promo_buyers (
  id         bigint generated always as identity primary key,
  name       text not null check (length(trim(name)) between 2 and 100),
  kind       text not null default 'shop' check (kind in ('shop', 'group')),
  phone      text check (char_length(phone) <= 20),
  wilaya     text check (char_length(wilaya) <= 60),
  code       text not null unique,
  owner_id   uuid unique references auth.users(id) on delete set null,   -- bought in the app; null = added by the admin
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.promo_packs (
  id         bigint generated always as identity primary key,
  buyer_id   bigint not null references public.promo_buyers(id),
  seats      int not null check (seats between 1 and 500),
  used       int not null default 0,
  price_da   int not null check (price_da >= 0),
  expires_at timestamptz not null default now() + interval '60 days',
  created_at timestamptz not null default now(),
  check (used between 0 and seats)
);
create index on public.promo_packs (buyer_id);

-- user_id has no foreign key on purpose: deleting an account keeps the count right.
create table public.promo_uses (
  user_id    uuid primary key,
  device_id  text unique,
  buyer_id   bigint not null references public.promo_buyers(id),
  pack_id    bigint not null references public.promo_packs(id),
  created_at timestamptz not null default now()
);

create table public.promo_attempts (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index on public.promo_attempts (user_id, at);

-- RLS on with no policy: the app can only go through the functions below.
alter table public.promo_buyers enable row level security;
alter table public.promo_packs enable row level security;
alter table public.promo_uses enable row level security;
alter table public.promo_attempts enable row level security;
revoke all on public.promo_buyers, public.promo_packs,
  public.promo_uses, public.promo_attempts from public, anon, authenticated;

-- 8 letters/digits without 0 O 1 I L, e.g. MARSA-7K2PMQ4X
create function public.promo_random_code() returns text
language sql volatile set search_path = '' as $$
  select 'MARSA-' || string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',
         1 + floor(random() * 31)::int, 1), '') from generate_series(1, 8)
$$;

create function public.admin_promo_add(p_name text, p_kind text, p_phone text, p_wilaya text,
                                      p_seats int, p_price_da int)
returns text language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_code text := public.promo_random_code();
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  insert into public.promo_buyers (name, kind, phone, wilaya, code)
  values (trim(p_name), p_kind, nullif(trim(p_phone), ''), nullif(trim(p_wilaya), ''), v_code)
  returning id into v_id;
  insert into public.promo_packs (buyer_id, seats, price_da) values (v_id, p_seats, p_price_da);
  return v_code;
end $$;

create function public.admin_promo_add_pack(p_buyer bigint, p_seats int, p_price_da int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  insert into public.promo_packs (buyer_id, seats, price_da) values (p_buyer, p_seats, p_price_da);
end $$;

-- For a leaked code: the old one stops, remaining seats move to the new one.
create function public.admin_promo_new_code(p_buyer bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text; v_owner uuid;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update public.promo_buyers set code = public.promo_random_code()
   where id = p_buyer returning code, owner_id into v_code, v_owner;
  if v_owner is null then return v_code; end if;
  insert into public.notifications (user_id, type, params, path) values (v_owner, 'pack_ready', '{}'::jsonb, '/plus');
  return null;   -- the buyer sees the new code in his account
end $$;

create function public.admin_promo_set_active(p_buyer bigint, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update public.promo_buyers set active = p_active where id = p_buyer;
end $$;

create function public.admin_promo_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
    select s.id, s.name, s.kind, s.phone, s.wilaya, s.active,
      case when s.owner_id is null then s.code end as code,   -- bought in the app: private to the buyer
      coalesce(sum(p.seats), 0) as seats,
      coalesce(sum(p.used), 0) as used,
      coalesce(sum(p.seats - p.used) filter (where p.expires_at > now()), 0) as remaining,
      coalesce(sum(p.seats - p.used) filter (where p.expires_at <= now()), 0) as expired,
      coalesce(sum(p.price_da), 0) as revenue_da,
      min(p.expires_at) filter (where p.expires_at > now() and p.used < p.seats) as next_expiry
    from public.promo_buyers s left join public.promo_packs p on p.buyer_id = s.id
    group by s.id) x), '[]'::jsonb);
end $$;

-- Called by the fisherman. status: ok | login | too_many | invalid_code |
-- already_subscribed | already_used | no_seats
create function public.redeem_promo(p_code text, p_device_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_buyer bigint; v_pack bigint;
  v_until timestamptz := now() + interval '30 days';
begin
  if v_user is null then return jsonb_build_object('status', 'login'); end if;
  -- one attempt at a time per user, so the hourly limit cannot be raced
  perform pg_advisory_xact_lock(hashtextextended('promo:' || v_user::text, 0));
  if (select count(*) from public.promo_attempts
       where user_id = v_user and at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into public.promo_attempts (user_id) values (v_user);

  -- the row lock queues simultaneous activations, so seats never oversell
  select id into v_buyer from public.promo_buyers
   where code = upper(trim(p_code)) and active for update;
  if v_buyer is null then return jsonb_build_object('status', 'invalid_code'); end if;

  if exists (select 1 from public.promo_uses
              where user_id = v_user or device_id = nullif(p_device_id, '')) then
    return jsonb_build_object('status', 'already_used');
  end if;
  if exists (select 1 from public.plus_subscriptions where user_id = v_user) then
    return jsonb_build_object('status', 'already_subscribed');
  end if;

  select id into v_pack from public.promo_packs
   where buyer_id = v_buyer and used < seats and expires_at > now()
   order by expires_at limit 1;
  if v_pack is null then return jsonb_build_object('status', 'no_seats'); end if;

  begin
    insert into public.promo_uses (user_id, device_id, buyer_id, pack_id)
    values (v_user, nullif(p_device_id, ''), v_buyer, v_pack);
  exception when unique_violation then
    return jsonb_build_object('status', 'already_used');
  end;
  update public.promo_packs set used = used + 1 where id = v_pack;
  insert into public.plus_subscriptions (user_id, plan, source, expires_at) values (v_user, 'gift', 'promo', v_until);
  return jsonb_build_object('status', 'ok', 'plus', public.my_plus());
end $$;

revoke execute on function public.promo_random_code(),
  public.admin_promo_add(text, text, text, text, int, int), public.admin_promo_add_pack(bigint, int, int),
  public.admin_promo_new_code(bigint), public.admin_promo_set_active(bigint, boolean),
  public.admin_promo_list(), public.redeem_promo(text, text) from public, anon, authenticated;
grant execute on function
  public.admin_promo_add(text, text, text, text, int, int), public.admin_promo_add_pack(bigint, int, int),
  public.admin_promo_new_code(bigint), public.admin_promo_set_active(bigint, boolean),
  public.admin_promo_list(), public.redeem_promo(text, text) to authenticated;

-- ---------- buying a pack in the app ----------

create or replace function public.plus_offer()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'month', s.price_month, 'year', s.price_year, 'pack', s.price_pack,
    'manual', s.manual_on and s.rip is not null and s.holder is not null,
    'card', s.card_on,
    'trial_hours', s.trial_hours,
    'rip', case when auth.uid() is not null and s.manual_on then s.rip end,
    'holder', case when auth.uid() is not null and s.manual_on then s.holder end)
  from public.plus_settings s where s.id = 1;
$$;

-- Same as 032, plus: 'pack_payment' (my last pack payment) and 'pack' (my code and its seats)
create or replace function public.my_plus()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'active', public.marsa_is_plus(auth.uid()),
    'until', (select s.expires_at from public.plus_subscriptions s where s.user_id = auth.uid() and s.expires_at > now()),
    'payment', (select jsonb_build_object('status', p.status, 'method', p.method, 'plan', p.plan, 'amount', p.amount,
                       'reference', p.reference, 'trial_until', p.trial_until, 'note', p.note, 'created_at', p.created_at)
                  from public.plus_payments p
                 where p.user_id = auth.uid() and p.plan <> 'pack' and (p.method = 'baridimob' or p.status = 'confirmed')
                 order by p.created_at desc limit 1),
    'pack_payment', (select jsonb_build_object('status', p.status, 'reference', p.reference, 'note', p.note)
                  from public.plus_payments p
                 where p.user_id = auth.uid() and p.plan = 'pack' order by p.created_at desc limit 1),
    'pack', (select jsonb_build_object('code', b.code, 'active', b.active, 'name', b.name,
                    'seats', coalesce(sum(k.seats), 0), 'used', coalesce(sum(k.used), 0),
                    'remaining', coalesce(sum(k.seats - k.used) filter (where k.expires_at > now()), 0),
                    'next_expiry', min(k.expires_at) filter (where k.expires_at > now() and k.used < k.seats))
               from public.promo_buyers b left join public.promo_packs k on k.buyer_id = b.id
              where b.owner_id = auth.uid() group by b.id));
$$;

-- The buyer sent the money with BaridiMob. Nothing opens before the admin confirms: a code goes to ten people.
create function public.submit_pack_payment(p_reference text, p_receipt text, p_name text, p_kind text, p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  cfg public.plus_settings;
  ref text := upper(regexp_replace(coalesce(p_reference, ''), '[^0-9A-Za-z]', '', 'g'));
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[\s-]', '', 'g');
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into cfg from public.plus_settings where id = 1;
  if not cfg.manual_on or cfg.rip is null or cfg.price_pack is null then raise exception 'plus_closed'; end if;
  if char_length(v_name) not between 2 and 100 or p_kind is null or p_kind not in ('shop', 'group')
     or v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'plus_bad_pack'; end if;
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
  insert into public.plus_payments (user_id, plan, days, amount, method, reference, receipt_path, note, pack)
    values (uid, 'pack', 30, cfg.price_pack, 'baridimob', ref, p_receipt, v_name || ' · ' || v_phone,
            jsonb_build_object('name', v_name, 'kind', p_kind, 'phone', v_phone));
  insert into public.notifications (user_id, type, params, path)
    select a.id, 'plus_new', jsonb_build_object('name', '🎣 ' || v_name, 'amount', cfg.price_pack::text), '/admin?tab=plus'
      from public.profiles a where a.is_admin;
  return public.my_plus();
end $$;
revoke all on function public.submit_pack_payment(text, text, text, text, text) from public, anon;
grant execute on function public.submit_pack_payment(text, text, text, text, text) to authenticated;

-- Same as 032, plus: a paid pack creates the buyer's code (or adds seats to it). Called by "money received".
create or replace function public.marsa_plus_paid(p_id uuid, p_by uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  pay public.plus_payments;
  ends timestamptz;
  v_buyer public.promo_buyers;
  v_pack bigint;
  own boolean;
begin
  update public.plus_payments set status = 'confirmed', trial_until = null, decided_at = now(), decided_by = p_by
   where id = p_id and status <> 'confirmed' returning * into pay;
  if not found or pay.user_id is null then return null; end if;

  if pay.plan = 'pack' then
    own := pay.pack->>'kind' = 'group';   -- the buyer is one of the ten; a shop keeps all ten for its customers
    insert into public.promo_buyers as b (owner_id, name, kind, phone, code)
      values (pay.user_id, pay.pack->>'name', pay.pack->>'kind', pay.pack->>'phone', public.promo_random_code())
    on conflict (owner_id) do update set name = excluded.name, kind = excluded.kind, phone = excluded.phone
    returning * into v_buyer;
    insert into public.promo_packs (buyer_id, seats, used, price_da)
      values (v_buyer.id, 10, case when own then 1 else 0 end, pay.amount) returning id into v_pack;
    if own then
      insert into public.promo_uses (user_id, buyer_id, pack_id) values (pay.user_id, v_buyer.id, v_pack) on conflict do nothing;
      insert into public.plus_subscriptions as s (user_id, plan, source, expires_at)
        values (pay.user_id, 'month', 'baridimob', now() + make_interval(days => pay.days))
      on conflict (user_id) do update set expires_at = greatest(s.expires_at, now()) + make_interval(days => pay.days)
      returning expires_at into ends;
    end if;
    insert into public.notifications (user_id, type, params, path)
      values (pay.user_id, 'pack_ready', '{}'::jsonb, '/plus');
    return ends;
  end if;

  insert into public.plus_subscriptions as s (user_id, plan, source, expires_at)
    values (pay.user_id, pay.plan, pay.method, now() + make_interval(days => pay.days))
  on conflict (user_id) do update
    set expires_at = greatest(s.expires_at, now()) + make_interval(days => pay.days), plan = excluded.plan, source = excluded.source
  returning expires_at into ends;
  insert into public.notifications (user_id, type, params, path)
    values (pay.user_id, 'plus_on', jsonb_build_object('until', to_char(ends at time zone 'Africa/Algiers', 'YYYY-MM-DD')), '/plus');
  return ends;
end $$;

commit;
notify pgrst, 'reload schema';
