-- Fingerprint of the rows that existed before the move (3 Dec 2026, 11:00 UTC). Same query on the old
-- Supabase project and on the Algeria server: equal counts and hashes = nothing was lost. Reads ids only.
select t, n, h from (
select 'auth.users' t, count(*) n, left(md5(string_agg(id::text, ',' order by id)),10) h from auth.users where created_at < '2026-12-03 11:00+00'
union all select 'profiles', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.profiles where created_at < '2026-12-03 11:00+00'
union all select 'listings', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.listings where created_at < '2026-12-03 11:00+00'
union all select 'listing_images', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.listing_images where created_at < '2026-12-03 11:00+00'
union all select 'professional_profiles', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.professional_profiles where created_at < '2026-12-03 11:00+00'
union all select 'professional_images', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.professional_images where created_at < '2026-12-03 11:00+00'
union all select 'portfolio_photos', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.portfolio_photos where created_at < '2026-12-03 11:00+00'
union all select 'subscriptions', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.subscriptions where created_at < '2026-12-03 11:00+00'
union all select 'fish_requests', count(*), left(md5(string_agg(id::text, ',' order by id)),10) from public.fish_requests where created_at < '2026-12-03 11:00+00'
union all select 'favorite_listings', count(*), null from public.favorite_listings where created_at < '2026-12-03 11:00+00'
union all select 'storage:' || bucket_id, count(*), null from storage.objects where created_at < '2026-12-03 11:00+00' group by bucket_id
) x order by t;
