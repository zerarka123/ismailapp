// Promo code from a link (/plus?code=...): kept while the visitor signs in, because /login only brings back the path.
const CODE = 'marsa.promo';
const DEVICE = 'marsa.device';

export const codeLink = (code) => `https://app.marsadz.app/plus?code=${code}`;

export function savedPromo() {
  const fromLink = new URLSearchParams(window.location.search).get('code')?.slice(0, 30) || '';
  try {
    if (fromLink) sessionStorage.setItem(CODE, fromLink);
    return fromLink || sessionStorage.getItem(CODE) || '';
  } catch {
    return fromLink;
  }
}

export function forgetPromo() {
  try {
    sessionStorage.removeItem(CODE);
  } catch {
    /* storage blocked */
  }
}

// A random number for this browser, so one phone does not take several seats. Clearing the browser's data resets it.
export function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE, id);
    }
    return id;
  } catch {
    return null;
  }
}
