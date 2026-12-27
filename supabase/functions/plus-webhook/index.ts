// Supabase Edge Function: Chargily Pay tells us a card payment is done -> Marsa Plus opens by itself.
// Only calls signed with our secret key are accepted; the amount must be the one we asked for; a repeated call changes nothing.
// Secret: CHARGILY_SECRET_KEY (same as plus-checkout).  Deploy: supabase functions deploy plus-webhook --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { readEvent, validSignature } from '../_shared/chargily.js';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('signature'), Deno.env.get('CHARGILY_SECRET_KEY')))) {
    return new Response('forbidden', { status: 403 });
  }
  let ev = null;
  try {
    ev = readEvent(JSON.parse(raw));
  } catch {
    return new Response('bad json', { status: 400 });
  }
  if (!ev) return new Response('ignored');
  const { data, error } = await admin.rpc('plus_card_result', { p_checkout: ev.checkout, p_paid: ev.paid, p_amount: ev.amount });
  if (error) {
    console.error('plus-webhook', error.message);
    return new Response('retry', { status: 500 });
  }
  if (data === 'unknown' || data === 'bad_amount') console.error('plus-webhook', data, ev.checkout);
  return new Response(data);
});
