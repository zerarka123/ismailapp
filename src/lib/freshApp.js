// The installed web app (home screen icon) opens from the files saved on the phone. The service worker fetches a new
// version behind the page, but nothing showed it: the old screens stayed until the app was fully closed and opened
// again, and a phone that only puts the app aside never even looked for a new version.
// Here: look for a new version each time the app comes back to the screen, and show it
//   - at once on the pages that are only read (home, sea), if no field was used there and nobody is touching them,
//   - otherwise on the next change of page. Nothing being written, no payment step and no chosen photo is lost.
// The Google Play app has no service worker: it changes only with a new release.

const CHECK_EVERY_MS = 60 * 1000;
const READ_ONLY = /^\/(sea(\/.*)?)?$/;
const FIELDS = 'input, select, textarea, label, [contenteditable]';
let ready = false; // a new version is in place, the page on screen is still the old one
let touched = false; // since the app was opened or came back
let field = false; // a field was used on this page

export function freshApp({ doc = document, nav = navigator, loc = window.location, now = Date.now } = {}) {
  const sw = nav.serviceWorker;
  if (!sw) return;
  let known = !!sw.controller; // false on the very first visit: that page is already the newest one
  let checked = now();

  const mark = (e) => {
    touched = true;
    if (e.type === 'input' || e.target?.closest?.(FIELDS)) field = true;
  };
  for (const e of ['pointerdown', 'keydown', 'input']) doc.addEventListener(e, mark, { capture: true, passive: true });

  sw.addEventListener('controllerchange', () => {
    if (!known) {
      known = true;
      return;
    }
    ready = true;
    if (!touched && !field && doc.visibilityState === 'visible' && READ_ONLY.test(loc.pathname)) {
      ready = false;
      loc.reload();
    }
  });

  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') return;
    touched = false;
    if (now() - checked < CHECK_EVERY_MS) return;
    checked = now();
    sw.getRegistration().then((r) => r?.update()).catch(() => {}); // offline: next time
  });
}

// Called on every change of page. True: the new page is being loaded from the new version.
export function pageChanged(url, go = (u) => window.location.replace(u)) {
  field = false;
  if (!ready) return false;
  ready = false;
  go(url);
  return true;
}
