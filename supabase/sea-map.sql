-- Marine weather map: caches for free map points and for the map layers grid. Run once on the server.
create table if not exists public.sea_cell_cache (
  cell text primary key,          -- "36.725_2.375": centre of a 0.05° cell, never an exact position
  hours jsonb not null,
  fetched_at timestamptz not null default now()
);
create table if not exists public.sea_grid (
  id int primary key check (id = 1),
  data jsonb,
  fetched_at timestamptz,
  refreshing_at timestamptz
);
insert into public.sea_grid (id) values (1) on conflict do nothing;
alter table public.sea_cell_cache enable row level security;  -- only the edge functions (service role) use them
alter table public.sea_grid enable row level security;
-- old cells are useless after a day
create or replace function public.marsa_prune_sea_cells() returns void language sql security definer set search_path = public as
$$ delete from public.sea_cell_cache where fetched_at < now() - interval '1 day' $$;
