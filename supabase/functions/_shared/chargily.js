// Chargily Pay V2 helpers shared by plus-checkout and plus-webhook (and tested by scripts/test-plus.mjs).
export const chargilyBase = (key) => (key.startsWith('test_') ? 'https://pay.chargily.net/test/api/v2' : 'https://pay.chargily.net/api/v2');

// The webhook's "signature" header = hex HMAC-SHA256 of the raw body, keyed with the secret key
export async function validSignature(raw, signature, key) {
  if (!key || !/^[0-9a-f]{64}$/i.test(signature || '')) return false;
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const sig = Uint8Array.from(signature.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', k, sig, enc.encode(raw)); // constant time
}

// Event -> what to do with it. null = nothing to do (answer 200 so it is not sent again).
export function readEvent(event) {
  const d = event?.data;
  if (typeof d?.id !== 'string') return null;
  if (event.type === 'checkout.paid') return { checkout: d.id, paid: true, amount: Number(d.amount) };
  if (['checkout.failed', 'checkout.canceled', 'checkout.expired'].includes(event.type)) return { checkout: d.id, paid: false, amount: null };
  return null;
}
