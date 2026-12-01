// Supabase Edge Function: sea forecast ("الطقس البحري").
//
// POST { port: <wilaya id of a sea point> }   (optional Authorization: Bearer <user session>)
// -> { port, fetchedAt, stale, plus, days: [...] }   see supabase/functions/_shared/sea.js (buildDays)
//
// 1) Only the 14 sea points in _shared/sea.js are accepted, never free coordinates: the Stormglass bill stays
//    bounded (one cached answer per point) and the phone's position never leaves the phone.
// 2) Weather + waves come from Stormglass and are cached in public.sea_cache for CACHE_HOURS; tides for a day.
//    If Stormglass fails, the last cached answer is served with stale: true.
// 3) Marsa Plus (public.plus_subscriptions) opens all 7 days; without it, today and tomorrow are open and the
//    other days keep only their sea level (danger warnings are never hidden).
//
// Secrets:  supabase secrets set STORMGLASS_KEY=<key from stormglass.io>
// Deploy:   supabase functions deploy sea-forecast --no-verify-jwt
//           (visitors without an account get the free days; the session, when sent, is verified below)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { portById, shapeHours, shapeTides, buildDays, FORECAST_DAYS } from '../_shared/sea.js';

const CACHE_HOURS = 3;
const TIDES_HOURS = 24;
const PARAMS = [
  'waveHeight', 'waveDirection', 'wavePeriod',
  'swellHeight', 'swellDirection', 'swellPeriod',
  'windSpeed', 'windDirection', 'gust',
  'airTemperature', 'waterTemperature', 'airPressure',
].join(',');
const SG = 'https://api.stormglass.io/v2';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'content-type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

// From local midnight today (Algeria, UTC+1) to the end of the 7th day
function window() {
  const now = new Date();
  const localMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), -1);
  const start = now.getTime() - localMidnight >= 24 * 3600e3 ? localMidnight + 24 * 3600e3 : localMidnight;
  return { start: Math.floor(start / 1000), end: Math.floor((start + FORECAST_DAYS * 24 * 3600e3) / 1000) };
}

async function stormglass(path: string, query: Record<string, string | number>) {
  const key = Deno.env.get('STORMGLASS_KEY');
  if (!key) throw new Error('STORMGLASS_KEY is not set');
  const url = `${SG}${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
  const res = await fetch(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`stormglass ${path} ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function isPlus(req: Request) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return false; // the anon key or an expired session: free days only
  const { data: plus } = await admin.rpc('marsa_is_plus', { uid: data.user.id });
  return plus === true;
}

async function forecast(port: { id: number; lat: number; lon: number }) {
  const { data: row } = await admin.from('sea_cache').select('*').eq('port_id', port.id).maybeSingle();
  const age = (at?: string | null) => (at ? Date.now() - new Date(at).getTime() : Infinity);
  let hours = row?.hours;
  let fetchedAt = row?.fetched_at;
  let tides = row?.tides ?? [];
  let tidesAt = row?.tides_at;
  let stale = false;

  if (age(fetchedAt) > CACHE_HOURS * 3600e3) {
    const { start, end } = window();
    try {
      const sg = await stormglass('/weather/point', { lat: port.lat, lng: port.lon, params: PARAMS, start, end });
      hours = shapeHours(sg.hours);
      fetchedAt = new Date().toISOString();
      if (age(tidesAt) > TIDES_HOURS * 3600e3) {
        try {
          const td = await stormglass('/tide/extremes/point', { lat: port.lat, lng: port.lon, start, end });
          tides = shapeTides(td.data);
          tidesAt = fetchedAt;
        } catch (e) {
          console.error(e); // tides are a bonus: keep the old ones
        }
      }
      await admin.from('sea_cache').upsert({ port_id: port.id, hours, fetched_at: fetchedAt, tides, tides_at: tidesAt });
    } catch (e) {
      console.error(e);
      if (!hours) throw e;
      stale = true;
    }
  }
  return { hours, tides, fetchedAt, stale };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let body: { port?: number } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body */
  }
  const port = portById(body.port);
  if (!port) return json({ error: 'bad_port' }, 400);
  try {
    const [plus, fc] = await Promise.all([isPlus(req), forecast(port)]);
    const days = buildDays(fc.hours, fc.tides, port, { plus });
    return json({ port: port.id, fetchedAt: fc.fetchedAt, stale: fc.stale, plus, days });
  } catch (e) {
    console.error(e);
    return json({ error: 'unavailable' }, 503);
  }
});
