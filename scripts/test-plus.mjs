// npm run test:plus — Chargily helpers: signature check, event reading, test/live address
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { chargilyBase, readEvent, validSignature } from '../supabase/functions/_shared/chargily.js';

const key = 'test_sk_example';
const raw = JSON.stringify({ type: 'checkout.paid', data: { id: 'c1', amount: 500, note: 'مرسى' } });
const sig = createHmac('sha256', key).update(raw).digest('hex');
assert.equal(await validSignature(raw, sig, key), true);
assert.equal(await validSignature(raw + ' ', sig, key), false);
assert.equal(await validSignature(raw, sig, 'other'), false);
assert.equal(await validSignature(raw, null, key), false);
assert.equal(await validSignature(raw, 'zz', key), false);
assert.equal(await validSignature(raw, sig, undefined), false);
assert.deepEqual(readEvent(JSON.parse(raw)), { checkout: 'c1', paid: true, amount: 500 });
assert.equal(readEvent({ type: 'checkout.failed', data: { id: 'c1' } }).paid, false);
assert.equal(readEvent({ type: 'customer.created', data: { id: 'x' } }), null);
assert.equal(readEvent(null), null);
assert.match(chargilyBase('test_sk_1'), /\/test\/api\/v2$/);
assert.doesNotMatch(chargilyBase('live_sk_1'), /test/);
console.log('plus: ok');
