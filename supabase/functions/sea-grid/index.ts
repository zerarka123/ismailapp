// Supabase Edge Function: data for the map layers of the marine weather screen (wind, currents, rain, waves).
//
// POST {}  ->  { fetchedAt, steps: ["2026-12-06T00:00", ...], points: [{ lat, lon, v: [[wind, windDir, wave,
//              cur, curDir, rain], ...one per step] }] }
//
// A fixed coarse grid over the Algerian sea (_shared/sea.js gridPoints, about 60 points, the ones on land are
// dropped) is fetched from Stormglass at most once every GRID_HOURS and kept in public.sea_grid (one row).
// The refresh runs in the background: callers always get the last saved grid at once.
// Nothing about the caller is sent anywhere: the request carries no position.
//
// Secrets: STORMGLASS_KEY (same as sea-forecast).   Deploy: supabase functions deploy sea-grid --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { gridPoints, shapeHours } from '../_shared/sea.js';

const GRID_HOURS = 12; // weather models are updated every 6 to 12 h
const STEP_HOURS = 3;
const SPAN_HOURS = 48;
const PARAMS = 'windSpeed,windDirection,waveHeight,currentSpeed,currentDirection,precipitation';
const SG = 'https://api.stormglass.io/v2';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'public, max-age=900' },
  });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function point(lat: number, lon: number, start: number, end: number) {
  const key = Deno.env.get('STORMGLASS_KEY');
  if (!key) throw new Error('STORMGLASS_KEY is not set');
  const q = new URLSearchParams({ lat: String(lat), lng: String(lon), params: PARAMS, start: String(start), end: String(end) });
  const res = await fetch(`${SG}/weather/point?${q}`, { headers: { Authorization: key }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`stormglass ${res.status} ${(await res.text()).slice(0, 200)}`);
  return shapeHours((await res.json()).hours);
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
    const start = Math.floor(Date.now() / 3600e3) * 3600;
    const end = start + SPAN_HOURS * 3600;
    let steps: string[] = [];
    const points = [];
    for (const p of gridPoints()) {
      try {
        const hours = (await point(p.lat, p.lon, start, end)).filter((_: unknown, i: number) => i % STEP_HOURS === 0);
        if (!hours.some((h: { wave: number | null }) => h.wave != null)) continue; // on land
        if (!steps.length) steps = hours.map((h: { t: string }) => h.t);
        points.push({ lat: p.lat, lon: p.lon, v: hours.map((h: Record<string, number | null>) => [h.wind, h.windDir, h.wave, h.cur, h.curDir, h.rain]) });
      } catch (e) {
        console.error('grid point', p, String(e));
        if (String(e).includes(' 402 ') || String(e).includes(' 429 ')) break; // quota: keep what we have
      }
    }
    if (points.length) {
      await admin.from('sea_grid').update({ data: { steps, points }, fetched_at: new Date().toISOString() }).eq('id', 1);
    }
  } finally {
    await admin.from('sea_grid').update({ refreshing_at: null }).eq('id', 1);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'method' }, 405);
  const { data: row } = await admin.from('sea_grid').select('data, fetched_at').eq('id', 1).maybeSingle();
  const old = !row?.fetched_at || Date.now() - new Date(row.fetched_at).getTime() > GRID_HOURS * 3600e3;
  if (old) {
    // @ts-ignore EdgeRuntime is provided by the Supabase edge runtime
    EdgeRuntime.waitUntil(refresh().catch((e) => console.error('grid refresh', String(e))));
  }
  if (!row?.data) return json({ fetchedAt: null, steps: [], points: [], warming: true });
  return json({ fetchedAt: row.fetched_at, ...row.data });
});
