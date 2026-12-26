// Supabase Edge Function: starts a card payment (Edahabia / CIB) for Marsa Plus on Chargily Pay.
// POST { plan: 'month' | 'year', lang } with the user's session -> { url }: the app sends the user there.
// The price always comes from public.plus_settings, never from the phone. Plus is opened by plus-webhook.
//
// Secrets: CHARGILY_SECRET_KEY (test_sk_... = test mode, live_sk_... = real money)
//          PUBLIC_API_URL      (optional, default https://api.marsadz.app) and APP_URL (default https://app.marsadz.app)
// Deploy:  supabase functions deploy plus-checkout --no-verify-jwt   (the session is verified below)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { chargilyBase } from '../_shared/chargily.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'content-type': 'application/json' } });
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const key = Deno.env.get('CHARGILY_SECRET_KEY');
  if (!key) return json({ error: 'not_configured' }, 503);

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: null };
  const user = auth?.user;
  if (!user) return json({ error: 'not_authenticated' }, 401);

  const body = await req.json().catch(() => ({}));
  const plan = body.plan === 'year' ? 'year' : 'month';
  const lang = ['ar', 'fr', 'en'].includes(body.lang) ? body.lang : 'ar';
  const { data: cfg } = await admin.from('plus_settings').select('price_month, price_year, card_on').eq('id', 1).single();
  const amount = plan === 'year' ? cfg?.price_year : cfg?.price_month;
  if (!cfg?.card_on || !amount) return json({ error: 'plus_closed' }, 409);

  // at most 10 attempts per hour and account
  const { count } = await admin.from('plus_payments').select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).eq('method', 'chargily').gt('created_at', new Date(Date.now() - 3600e3).toISOString());
  if ((count ?? 0) >= 10) return json({ error: 'plus_too_many' }, 429);

  const api = Deno.env.get('PUBLIC_API_URL') || 'https://api.marsadz.app';
  const app = Deno.env.get('APP_URL') || 'https://app.marsadz.app';
  try {
    const res = await fetch(`${chargilyBase(key)}/checkouts`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        amount,
        currency: 'dzd',
        payment_method: 'edahabia',
        locale: lang,
        description: `Marsa Plus (${plan === 'year' ? '365' : '30'} j)`,
        success_url: `${app}/plus?paid=1`,
        failure_url: `${app}/plus?paid=0`,
        webhook_endpoint: `${api}/functions/v1/plus-webhook`,
      }),
    });
    if (!res.ok) throw new Error(`chargily ${res.status} ${(await res.text()).slice(0, 300)}`);
    const checkout = await res.json();
    // saved before the user gets the link, so the webhook always finds the row
    const { error } = await admin.from('plus_payments').insert({
      user_id: user.id, plan, days: plan === 'year' ? 365 : 30, amount, method: 'chargily', checkout_id: checkout.id,
    });
    if (error) throw error;
    return json({ url: checkout.checkout_url });
  } catch (e) {
    console.error('plus-checkout', e);
    return json({ error: 'unavailable' }, 502);
  }
});
