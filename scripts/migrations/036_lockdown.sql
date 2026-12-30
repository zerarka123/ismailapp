-- 036: puts back the table and function permissions that were lost when the database moved to our own server.
-- Everything runs in one transaction with its own tests: if one test fails, nothing is changed. Safe to run again.
begin;
set local lock_timeout = '10s';

-- the permissions as they were, to be able to go back (not visible from the app)
create schema if not exists marsa_backup;
revoke all on schema marsa_backup from public;
create table if not exists marsa_backup.permissions_036 as
  select now() as at, 'table'::text as kind, c.oid::regclass::text as name, null::text as col, c.relacl::text as acl
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  union all select now(), 'column', a.attrelid::regclass::text, a.attname::text, a.attacl::text
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and a.attacl is not null
  union all select now(), 'function', p.oid::regprocedure::text, null, p.proacl::text
    from pg_proc p where p.pronamespace = 'public'::regnamespace;

-- ---------- helpers (temporary) ----------
create function pg_temp.has_t(t text) returns boolean language sql as $$ select to_regclass('public.' || t) is not null $$;
-- grants p_priv on the columns of the list that exist
create function pg_temp.grant_cols(p_priv text, t text, cols text[], p_role text) returns void language plpgsql as $$
declare c text;
begin
  if not pg_temp.has_t(t) then return; end if;
  select string_agg(quote_ident(a.attname), ', ') into c from pg_attribute a
   where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped and a.attname = any (cols);
  if c is not null then execute format('grant %s (%s) on public.%I to %I', p_priv, c, t, p_role); end if;
end $$;
-- takes a privilege back from the table AND from each of its columns
create function pg_temp.take(t text, p_privs text[], p_roles text[]) returns void language plpgsql as $$
declare p text; r text; cols text;
begin
  if not pg_temp.has_t(t) then return; end if;
  select string_agg(quote_ident(attname), ', ') into cols from pg_attribute
   where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped;
  foreach r in array p_roles loop foreach p in array p_privs loop
    execute format('revoke %s on public.%I from %I', p, t, r);
    if p in ('select', 'insert', 'update', 'references') then
      execute format('revoke %s (%s) on public.%I from %I', p, cols, t, r);
    end if;
  end loop; end loop;
end $$;

-- ---------- 1) tables ----------
do $$
declare r record; t text; all_p text[] := array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'];
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
              and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e') loop
    -- visitors write nothing directly; nobody truncates through the API
    perform pg_temp.take(r.relname, array['insert', 'update', 'delete', 'truncate', 'references', 'trigger'], array['anon']);
    perform pg_temp.take(r.relname, array['truncate', 'references', 'trigger'], array['authenticated']);
    execute format('revoke all on public.%I from public', r.relname);
  end loop;

  -- internal tables: only the server functions use them
  foreach t in array array['push_jobs', 'web_push_subscriptions', 'app_activity_daily', 'user_last_seen', 'contact_clicks',
      'item_views', 'sponsor_stats', 'sea_alert_log', 'screen_visits', 'sea_cache', 'sea_grid', 'sea_cell_cache',
      'plus_settings', 'promo_buyers', 'promo_packs', 'promo_uses', 'promo_attempts'] loop
    perform pg_temp.take(t, all_p, array['anon', 'authenticated']);
  end loop;

  -- read only from the app
  foreach t in array array['plus_subscriptions', 'plus_payments', 'push_tokens', 'announcement_reads', 'subscriptions',
      'plans', 'app_settings', 'wilayas', 'boat_types', 'guide_categories'] loop
    perform pg_temp.take(t, array['insert', 'update', 'delete'], array['authenticated']);
  end loop;
  foreach t in array array['plus_subscriptions', 'plus_payments', 'push_tokens', 'announcement_reads', 'subscriptions',
      'profiles', 'notifications', 'notification_prefs', 'favorite_listings', 'reports', 'fish_requests', 'fish_request_contacts',
      'fish_offers', 'fish_reports', 'fish_follows'] loop
    perform pg_temp.take(t, array['select'], array['anon']);
  end loop;

  -- profiles: a member edits only these columns (never is_admin, is_verified...)
  perform pg_temp.take('profiles', array['insert', 'update', 'delete'], array['authenticated']);
  perform pg_temp.grant_cols('update', 'profiles',
    array['full_name', 'phone', 'wilaya_id', 'preferred_lang', 'documents_url', 'verification_status'], 'authenticated');

  -- listings: what the forms send; dates, sponsoring and place in the feed stay with the server
  perform pg_temp.take('listings', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'listings', array['seller_id', 'seller_name', 'kind', 'boat_type_id', 'title', 'description',
    'price_dzd', 'price_currency', 'length_m', 'year_built', 'engine_info', 'wilaya_id', 'place_text', 'condition', 'gear_type',
    'product_type', 'unit', 'quantity', 'offer_days', 'video_path', 'fish_species', 'profession'], 'authenticated');
  perform pg_temp.grant_cols('update', 'listings', array['status'], 'authenticated');

  -- business accounts: badge, status and subscription are changed only by the admin functions
  perform pg_temp.take('professional_profiles', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'professional_profiles', array['owner_id', 'pro_type', 'category_id', 'business_name',
    'description', 'wilaya_id', 'address', 'latitude', 'longitude'], 'authenticated');

  -- same grants as migrations 003 and 023
  perform pg_temp.take('notifications', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('update', 'notifications', array['read_at'], 'authenticated');
  perform pg_temp.take('portfolio_photos', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'portfolio_photos', array['owner_id', 'professional_id', 'storage_path', 'caption'], 'authenticated');
  perform pg_temp.take('portfolio_videos', array['update'], array['authenticated']);
  perform pg_temp.take('fish_requests', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'fish_requests', array['user_id', 'category', 'item', 'quantity', 'wilaya_id', 'commune', 'urgency'], 'authenticated');
  perform pg_temp.grant_cols('update', 'fish_requests', array['status'], 'authenticated');
  perform pg_temp.take('fish_request_contacts', array['insert', 'update', 'delete'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'fish_request_contacts', array['request_id', 'phone', 'whatsapp'], 'authenticated');
  perform pg_temp.take('fish_offers', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'fish_offers', array['request_id', 'seller_id', 'available', 'price_dzd', 'quantity', 'phone', 'whatsapp'], 'authenticated');
  perform pg_temp.take('fish_follows', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'fish_follows', array['user_id', 'seller_id', 'species'], 'authenticated');
  perform pg_temp.take('fish_reports', array['insert', 'update'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'fish_reports', array['reporter_id', 'target_type', 'target_id', 'reason'], 'authenticated');
  perform pg_temp.grant_cols('update', 'fish_reports', array['status'], 'authenticated');
  perform pg_temp.take('reports', array['insert', 'update', 'delete'], array['authenticated']);
  perform pg_temp.grant_cols('insert', 'reports', array['reporter_id', 'listing_id', 'professional_id', 'reason'], 'authenticated');
end $$;

-- ---------- 2) second lock on the columns that matter, even if the grants are lost again one day ----------
-- Not SECURITY DEFINER on purpose: current_user is then the real caller. Our own functions run as the owner and pass.
create or replace function public.marsa_guard_columns()
returns trigger language plpgsql set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; c text;
begin
  if current_user not in ('anon', 'authenticated') or public.marsa_is_admin() then return new; end if;
  foreach c in array tg_argv loop
    if tg_op = 'UPDATE' and (n -> c) is distinct from (o -> c) then
      raise exception 'not allowed: %', c using errcode = '42501';
    elsif tg_op = 'INSERT' and coalesce(n ->> c, 'false') <> 'false' then
      raise exception 'not allowed: %', c using errcode = '42501';
    end if;
  end loop;
  if tg_op = 'UPDATE' and tg_table_name = 'profiles' and (n -> 'verification_status') is distinct from (o -> 'verification_status')
     and n ->> 'verification_status' is distinct from 'pending' then
    raise exception 'not allowed: verification_status' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'listings' and (n -> 'status') is distinct from (o -> 'status')
     and not (o ->> 'status' = 'published' and n ->> 'status' = 'sold') then
    raise exception 'not allowed: status' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.marsa_guard_columns() from public, anon, authenticated;
-- the name starts with "aaa" so it runs before the other triggers and sees only what the caller sent
drop trigger if exists aaa_marsa_guard on public.profiles;
create trigger aaa_marsa_guard before insert or update on public.profiles
  for each row execute function public.marsa_guard_columns('is_admin', 'is_verified');
drop trigger if exists aaa_marsa_guard on public.listings;
create trigger aaa_marsa_guard before update on public.listings
  for each row execute function public.marsa_guard_columns('seller_id', 'sponsored_until', 'bumped_at', 'published_at', 'expires_at', 'created_at');
drop trigger if exists aaa_marsa_guard on public.professional_profiles;
create trigger aaa_marsa_guard before update on public.professional_profiles
  for each row execute function public.marsa_guard_columns('owner_id', 'badge_verified', 'status', 'subscription_ends_at');

-- ---------- 3) functions ----------
create temp table keep_fn (name text primary key, anon boolean) on commit drop;
insert into keep_fn (name, anon) values
  ('is_admin', true), ('marsa_is_admin', true), ('marsa_my_audience', true), ('site_stats', true), ('get_ads', true),
  ('report_ad', true), ('public_profile', true), ('plus_offer', true),
  ('track_app_open', true), ('track_view', true), ('track_screen', true), ('track_sponsor', true),
  ('track_contact', false), ('my_plus', false), ('my_sponsor_stats', false), ('marsa_my_sponsor_ids', false),
  ('submit_plus_payment', false), ('submit_pack_payment', false), ('redeem_promo', false),
  ('update_my_listing', false), ('update_my_professional', false), ('bump_listing', false), ('renew_listing', false),
  ('set_ad_paused', false), ('delete_my_account', false), ('mark_announcement_read', false),
  ('register_push_token', false), ('unregister_push_token', false), ('register_web_push', false), ('unregister_web_push', false),
  ('is_fish_seller', false), ('can_publish_portfolio', false), ('is_active_pro', false), ('listing_limits', false);

do $$
declare f record; why text;
begin
  for f in
    select p.oid, p.oid::regprocedure as sig, p.proname::text as name, p.prosecdef, p.prosrc,
           p.prorettype = 'trigger'::regtype as is_trigger, k.anon as keep_anon, k.name is not null as keep
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace left join keep_fn k on k.name = p.proname
     where n.nspname = 'public' and p.prokind = 'f'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    if f.is_trigger then
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
      continue;
    end if;
    if not f.prosecdef and not f.keep then continue; end if;   -- runs with the caller's own rights: harmless
    execute format('grant execute on function %s to service_role', f.sig);
    if f.keep then
      execute format('revoke all on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to authenticated', f.sig);
      if f.keep_anon then execute format('grant execute on function %s to anon', f.sig); end if;
    elsif f.name like 'admin\_%' and f.prosrc ~ 'is_admin' then
      execute format('revoke all on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to authenticated', f.sig);   -- checks the admin inside
    elsif exists (select 1 from pg_policies x where coalesce(x.qual, '') || coalesce(x.with_check, '') ~ ('\m' || f.name || '\('))
       or exists (select 1 from pg_proc q join pg_namespace qn on qn.oid = q.pronamespace
                   where qn.nspname = 'public' and not q.prosecdef and q.oid <> f.oid and q.prosrc ~ ('\m' || f.name || '\(')) then
      raise notice 'REVIEW kept (used by a rule or another function): %', f.sig;
    else
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
      raise notice 'closed: %', f.sig;
    end if;
  end loop;
end $$;

-- new tables and functions start closed: every migration must grant what it opens
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

-- ---------- 4) push addresses: only the real push services, so nobody makes our server call another address ----------
create or replace function public.register_web_push(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_endpoint is null or length(p_endpoint) not between 20 and 2000
     or p_endpoint !~ '^https://((fcm|android)\.googleapis\.com|jmt[0-9]+\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)/' then
    raise exception 'bad_endpoint';
  end if;
  if p_p256dh is null or p_auth is null or length(p_p256dh) > 200 or length(p_auth) > 100 then raise exception 'bad_keys'; end if;
  insert into public.web_push_subscriptions (endpoint, user_id, p256dh, auth, updated_at)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, now())
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end $$;

-- ---------- 5) promo codes from a cryptographic random source ----------
do $$ begin
  if to_regprocedure('public.promo_random_code()') is not null then
    execute $f$ create or replace function public.promo_random_code() returns text language sql volatile set search_path = '' as $b$
      select 'MARSA-' || string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + get_byte(uuid_send(gen_random_uuid()), 0) % 31, 1), '')
        from generate_series(1, 8)
    $b$ $f$;
    revoke all on function public.promo_random_code() from public, anon, authenticated;
  end if;
end $$;

-- ---------- 6) public buckets accept only photos / videos (limits already set are kept) ----------
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id in ('listing-images', 'pro-images', 'avatars') and allowed_mime_types is null;
update storage.buckets set allowed_mime_types = array['video/mp4', 'video/quicktime', 'image/jpeg']
 where id = 'portfolio-videos' and allowed_mime_types is null;
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
 where id = 'verification-docs' and allowed_mime_types is null;
update storage.buckets set file_size_limit = 10485760 where id in ('listing-images', 'pro-images', 'avatars', 'verification-docs') and file_size_limit is null;
update storage.buckets set public = false where id in ('verification-docs', 'plus-receipts') and public;

-- ---------- 7) tests: one failure cancels everything ----------
do $$
declare bad text; u uuid; l uuid; ok boolean;
begin
  select string_agg(x, ', ') into bad from (values
    ('profiles.is_admin', has_column_privilege('authenticated', 'public.profiles', 'is_admin', 'update')),
    ('profiles anon', has_table_privilege('anon', 'public.profiles', 'update')),
    ('listings.sponsored_until', has_column_privilege('authenticated', 'public.listings', 'sponsored_until', 'update')),
    ('professional_profiles.badge', has_column_privilege('authenticated', 'public.professional_profiles', 'badge_verified', 'update')),
    ('push_jobs', has_table_privilege('authenticated', 'public.push_jobs', 'insert')),
    ('web_push', has_table_privilege('authenticated', 'public.web_push_subscriptions', 'select')),
    ('announcement_targets', has_function_privilege('anon', 'public.marsa_announcement_targets(text[])', 'execute')),
    ('push_job_targets', has_function_privilege('authenticated', 'public.marsa_push_job_targets(bigint)', 'execute')),
    ('sea_alert', has_function_privilege('anon', 'public.marsa_sea_alert(int, date, text, text, text, numeric, int)', 'execute'))
  ) v (x, open) where open;
  if bad is not null then raise exception 'STILL OPEN: %', bad; end if;

  select string_agg(x, ', ') into bad from (values
    ('profiles.full_name', has_column_privilege('authenticated', 'public.profiles', 'full_name', 'update')),
    ('profiles.select', has_table_privilege('authenticated', 'public.profiles', 'select')),
    ('listings.insert', has_column_privilege('authenticated', 'public.listings', 'title', 'insert')),
    ('listings.select', has_any_column_privilege('anon', 'public.listings', 'select')),
    ('listing_contacts.insert', has_any_column_privilege('authenticated', 'public.listing_contacts', 'insert')),
    ('listing_images.insert', has_any_column_privilege('authenticated', 'public.listing_images', 'insert')),
    ('pros.insert', has_column_privilege('authenticated', 'public.professional_profiles', 'business_name', 'insert')),
    ('is_admin()', has_function_privilege('anon', 'public.is_admin()', 'execute')),
    ('my_plus()', has_function_privilege('authenticated', 'public.my_plus()', 'execute')),
    ('service targets', has_function_privilege('service_role', 'public.marsa_announcement_targets(text[])', 'execute'))
  ) v (x, open) where not open;
  if bad is not null then raise exception 'BROKEN FOR MEMBERS: %', bad; end if;

  -- act as a real member, then undo
  select p.id into u from public.profiles p where not coalesce(p.is_admin, false)
   order by exists (select 1 from public.professional_profiles q where q.owner_id = p.id) desc limit 1;
  if u is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', u::text, true);
    begin
      execute 'set local role authenticated';
      update public.profiles set full_name = full_name, phone = phone, wilaya_id = wilaya_id, preferred_lang = preferred_lang where id = u;
      if not found then raise exception 'BROKEN FOR MEMBERS: own profile'; end if;
      perform public.my_plus();
      perform 1 from public.listings limit 1;
      -- posting an ad must not meet a permission error (a posting limit of that member is fine)
      begin
        insert into public.listings (seller_id, seller_name, kind, title, description, price_dzd, wilaya_id, condition)
          values (u, 'test', 'engine', 'test permissions 036', 'test permissions 036', 1000, 16, 'used') returning id into l;
        insert into public.listing_contacts (listing_id, phone) values (l, '0550000000');
        insert into public.listing_images (listing_id, storage_path, sort_order) values (l, u::text || '/x.jpg', 0);
        update public.listings set status = 'sold' where id = l;
        delete from public.listings where id = l;
      exception when insufficient_privilege then raise exception 'BROKEN FOR MEMBERS: posting an ad (%)', sqlerrm;
        when others then raise notice 'posting test stopped by: %', sqlerrm;
      end;
      begin
        ok := false;
        update public.profiles set is_admin = true where id = u;
      exception when insufficient_privilege then ok := true;
      end;
      if not ok then raise exception 'STILL OPEN: member can become admin'; end if;
      raise exception 'undo_test';
    exception when others then
      if sqlerrm <> 'undo_test' then raise; end if;
    end;
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
  raise notice 'ALL TESTS PASSED';
end $$;

commit;
notify pgrst, 'reload schema';

-- result shown on screen. Every admin in this list must be known to you.
select 'OK: permissions repaired' as result,
       (select string_agg(coalesce(p.full_name, '?') || ' <' || u.email || '>', ' | ') from public.profiles p join auth.users u on u.id = p.id where p.is_admin) as admins,
       (select count(*) from public.web_push_subscriptions
         where endpoint !~ '^https://((fcm|android)\.googleapis\.com|jmt[0-9]+\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)/') as odd_push_addresses,
       (select string_agg(c.relname, ', ') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity) as tables_without_rls,
       (select string_agg(p.proname, ', ') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%' and p.prosrc !~ 'is_admin') as admin_functions_unchecked,
       (select string_agg(source || ' ' || n, ', ') from (select source, count(*) n from public.plus_subscriptions group by 1) q) as plus_by_source;
