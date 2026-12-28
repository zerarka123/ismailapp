// Supabase Edge Function: data for the map layers of the marine weather screen (wind, currents, rain, waves, pressure, air temperature).
//
// POST {} (optional Authorization: Bearer <user session>)
//   ->  { fetchedAt, plus, steps: ["2026-12-06T00:00", ...], points: [{ lat, lon, v: [[wind, windDir, wave,
//              cur, curDir, rain, pressure, airTemp], ...one per step] }] }
//
// A fixed coarse grid over the Algerian sea (_shared/sea.js gridPoints, about 60 points, the ones on land are
// dropped) is fetched from Open-Meteo at most once every GRID_HOURS and kept in public.sea_grid (one row).
// The refresh runs in the background: callers always get the last saved grid at once.
// Everyone gets the first 48 hours, Marsa Plus (and admins) all the days.
// Nothing about the caller is sent anywhere: the request carries no position.
//
// No secret is needed (Open-Meteo, free, non-commercial, CC BY 4.0).   Deploy: supabase functions deploy sea-grid --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { gridPoints, openMeteoHours, buildGrid, freeGrid, FORECAST_DAYS, NEAR_DAYS } from '../_shared/sea.js';

const GRID_HOURS = 12; // weather models are updated every 6 to 12 h

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'private, max-age=900', vary: 'authorization' },
  });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function isPlus(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return false; // the anon key or an expired session
  const { data: plus } = await admin.rpc('marsa_is_plus', { uid: data.user.id });
  return plus === true;
}

async function refresh() {
  // one refresh at a time: claim the row for 10 minutes
  const claim = new Date(Date.now() - 10 * 60e3).toISOString();
  const { data: got } = await admin
    .from('sea_grid')
    .update({ refreshing_at: new Date().toISOString() })
    .eq('id', 1)
    .or(`refreshing_at.is.null,refreshing_at.lt.${claim}`)
    .select('id');
  if (!got?.length) return;
  try {
    const grid = gridPoints();
    const all = await openMeteoHours(grid, FORECAST_DAYS + 1, { farTimeout: 30000 });
    const { steps, points } = buildGrid(grid, all);
    if (points.length) {
      // without the far days, try again in an hour instead of GRID_HOURS
      const full = all.some((h) => h.length > NEAR_DAYS * 24);
      const at = Date.now() - (full ? 0 : (GRID_HOURS - 1) * 3600e3);
      await admin.from('sea_grid').update({ data: { steps, points }, fetched_at: new Date(at).toISOString() }).eq('id', 1);
    }
  } finally {
    await admin.from('sea_grid').update({ refreshing_at: null }).eq('id', 1);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'method' }, 405);
  const [plus, { data: row }] = await Promise.all([
    isPlus(req),
    admin.from('sea_grid').select('data, fetched_at').eq('id', 1).maybeSingle(),
  ]);
  const old = !row?.fetched_at || Date.now() - new Date(row.fetched_at).getTime() > GRID_HOURS * 3600e3;
  if (old) {
    // @ts-ignore EdgeRuntime is provided by the Supabase edge runtime
    EdgeRuntime.waitUntil(refresh().catch((e) => console.error('grid refresh', String(e))));
  }
  if (!row?.data) return json({ fetchedAt: null, steps: [], points: [], warming: true, plus });
  return json({ fetchedAt: row.fetched_at, plus, ...(plus ? row.data : freeGrid(row.data)) });
});
