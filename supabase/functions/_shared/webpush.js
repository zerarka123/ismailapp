// Only the real push services of browsers: the address comes from the phone, so it could point anywhere.
// Keep in sync with register_web_push (migration 036).
const HOST = /^((fcm|android)\.googleapis\.com|jmt\d+\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/;
export function isPushService(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && HOST.test(u.hostname);
  } catch {
    return false;
  }
}
