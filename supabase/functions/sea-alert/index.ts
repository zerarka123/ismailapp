// Supabase Edge Function: sea danger alerts. Called every 3 hours by a cron on the server (see
// scripts/sea-alert-cron.md), with the header x-webhook-secret = WEBHOOK_SECRET (same secret as send-push).
// For each of the 14 sea points: fresh forecast (sea_cache, Open-Meteo), then if today (hours still to come) or
// tomorrow has a "danger" sea level, public.marsa_sea_alert() notifies the people of that wilaya, once per port and day.
// Deploy: supabase functions deploy sea-alert --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { PORTS, openMeteoHours, dangerDays, keepFar, FORECAST_DAYS } from '../_shared/sea.js';

const CACHE_HOURS = 3;
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  const secret = Deno.env.get('WEBHOOK_SECRET');
  if (!secret || req.headers.get('x-webhook-secret') !== secret) return new Response('forbidden', { status: 403 });

  const { data: rows } = await admin.from('sea_cache').select('port_id, hours, fetched_at');
  const cached = new Map((rows || []).map((r) => [r.port_id, r]));
  const stale = PORTS.filter((p) => {
    const r = cached.get(p.id);
    return !r?.hours || Date.now() - new Date(r.fetched_at).getTime() > CACHE_HOURS * 3600e3;
  });
  if (stale.length) {
    try {
      const fresh = await openMeteoHours(stale, FORECAST_DAYS + 1, { farTimeout: 30000 }); // same days as sea-forecast: they share the cache
      const fetchedAt = new Date().toISOString();
      for (let i = 0; i < stale.length; i++) {
        const hours = keepFar(fresh[i], cached.get(stale[i].id)?.hours);
        cached.set(stale[i].id, { port_id: stale[i].id, hours, fetched_at: fetchedAt });
        await admin.from('sea_cache').upsert({ port_id: stale[i].id, hours, fetched_at: fetchedAt });
      }
    } catch (e) {
      console.error('sea-alert open-meteo', String(e)); // keep going with what is cached
    }
  }

  const sent: Record<string, unknown>[] = [];
  for (const p of PORTS) {
    const hours = cached.get(p.id)?.hours;
    if (!hours) continue;
    for (const d of dangerDays(hours)) {
      const { data, error } = await admin.rpc('marsa_sea_alert', {
        p_port: p.id, p_day: d.day, p_when: d.when, p_port_ar: p.ar, p_port_fr: p.fr, p_wave: d.wave, p_wind: d.wind,
      });
      if (error) console.error('marsa_sea_alert', p.id, error.message);
      else if (data > 0) sent.push({ port: p.fr, day: d.day, users: data });
    }
  }
  return json({ checked: PORTS.length, refreshed: stale.length, alerts: sent });
});
