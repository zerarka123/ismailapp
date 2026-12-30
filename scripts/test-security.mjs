// npm run test:security: redirects after sign-in stay in the app, pushes go only to browser push services
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPushService } from '../supabase/functions/_shared/webpush.js';

const src = readFileSync(new URL('../src/lib/format.js', import.meta.url), 'utf8');
const safeNext = new Function(`return ${src.match(/export const safeNext = (.*);/)[1]}`)();
for (const ok of ['/', '/plus?promo=MARSA-7K2PMQ4X', '/listing/abc#x', '/guide/fisher/fishermen']) assert.equal(safeNext(ok), ok);
for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '\\\\evil.example', 'javascript:alert(1)']) assert.equal(safeNext(bad), '/', String(bad));

for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://par02p.notify.windows.com/w/?token=x']) assert.equal(isPushService(ok), true, ok);
for (const bad of ['http://fcm.googleapis.com/x', 'https://10.0.0.1/x', 'https://localhost/x', 'https://evilfcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com@evil.example/x', 'https://fcm.googleapis.com:8443/x', null]) assert.equal(isPushService(bad), false, String(bad));
console.log('security: ok');
