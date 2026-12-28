import { useEffect } from 'react';
import { CAN_SELL } from './plus';

// Meta Pixel for the ads of Marsa Plus. Rules:
//   - website / installed web app only: never in the Android build (its store listing says no ad tracking);
//   - only on the Plus page, and only after the visitor said yes (PixelConsent);
//   - no name, email, phone, operation number or receipt is ever sent.
// Empty id = everything here is off.
export const PIXEL_ID = '1160792903489407';

const KEY = 'marsa.pixel-consent';
export const PIXEL_ON = !!PIXEL_ID && CAN_SELL;

export function pixelChoice() {
  try {
    return localStorage.getItem(KEY); // 'yes' | 'no' | null
  } catch {
    return 'no';
  }
}
export function setPixelChoice(yes) {
  try {
    localStorage.setItem(KEY, yes ? 'yes' : 'no');
  } catch {
    /* storage blocked: nothing is loaded next time either */
  }
  if (!yes) window.fbq?.('consent', 'revoke');
}

function load() {
  if (window.fbq) return;
  const f = (window.fbq = function (...args) {
    f.callMethod ? f.callMethod(...args) : f.queue.push(args);
  });
  window._fbq = f;
  f.push = f;
  f.loaded = true;
  f.version = '2.0';
  f.queue = [];
  f.disablePushState = true; // moving to another screen sends nothing
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://connect.facebook.net/en_US/fbevents.js';
  document.head.appendChild(s);
  window.fbq('set', 'autoConfig', false, PIXEL_ID); // no automatic reading of buttons and form fields
  window.fbq('init', PIXEL_ID);
}

export function trackPixel(event, data) {
  if (!PIXEL_ON || pixelChoice() !== 'yes') return;
  try {
    load();
    window.fbq('consent', 'grant');
    window.fbq('track', event, data);
  } catch {
    /* never let advertising statistics break a payment */
  }
}

// The Plus page was opened (or the visitor has just agreed)
export function usePlusPageView(choice) {
  useEffect(() => {
    if (choice !== 'yes') return;
    trackPixel('PageView');
    trackPixel('ViewContent', { content_name: 'marsa_plus' });
  }, [choice]);
}
