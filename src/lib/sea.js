import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { getPosition } from './geo';
import { PORTS, DEFAULT_PORT, portById, nearestPort } from '../../supabase/functions/_shared/sea.js';

export { PORTS, portById, seaLevel, verdict, localToday, FREE_DAYS } from '../../supabase/functions/_shared/sea.js';

// The forecast comes from Marsa's server (edge function sea-forecast, Stormglass behind it). The phone keeps the
// last answer of each port for CACHE_MS and shows it at once (also offline).
const CACHE_MS = 30 * 60 * 1000;
const CACHE_PREFIX = 'marsa.sea2.';
const PORT_KEY = 'marsa.sea.port';
const GPS_KEY = 'marsa.sea.gps';

const cacheKey = (portId, userId) => `${CACHE_PREFIX}${portId}.${userId || 'anon'}`;
function readCache(key) {
  try {
    const c = JSON.parse(localStorage.getItem(key));
    return c && Array.isArray(c.data?.days) ? c : null;
  } catch {
    return null;
  }
}

export async function fetchSea(portId) {
  const { data, error } = await supabase.functions.invoke('sea-forecast', { body: { port: portId } });
  if (error || !data?.days) throw error || new Error('sea');
  return data;
}

export function useSeaForecast(portId, userId) {
  const key = cacheKey(portId, userId);
  const [state, setState] = useState(() => ({ data: readCache(key)?.data || null, loading: false, error: false }));

  const load = useCallback(
    async (force = false) => {
      const cached = readCache(key);
      if (cached) setState((s) => ({ ...s, data: cached.data }));
      if (!force && cached && Date.now() - cached.t < CACHE_MS) return;
      setState((s) => ({ ...s, loading: true, error: false }));
      try {
        const data = await fetchSea(portId);
        try {
          localStorage.setItem(key, JSON.stringify({ t: Date.now(), data }));
        } catch {
          /* storage full: keep it in memory */
        }
        setState({ data, loading: false, error: false });
      } catch {
        setState((s) => ({ ...s, loading: false, error: !s.data }));
      }
    },
    [key, portId]
  );

  useEffect(() => {
    setState({ data: readCache(key)?.data || null, loading: false, error: false });
    load();
    const onShow = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [key, load]);

  return { ...state, reload: () => load(true) };
}

// Which sea point to show: the one the user picked, else the nearest to the phone (GPS, computed on the phone),
// else the user's wilaya, else Algiers. `km` is set when the point comes from the GPS.
export function useSeaPort(wilayaId) {
  const [sel, setSel] = useState(() => {
    try {
      const gps = JSON.parse(localStorage.getItem(GPS_KEY));
      if (gps && portById(gps.id)) return { id: gps.id, km: gps.km, gps: true };
      const saved = Number(localStorage.getItem(PORT_KEY));
      if (portById(saved)) return { id: saved, gps: false };
    } catch {
      /* storage blocked */
    }
    return { id: portById(wilayaId) ? Number(wilayaId) : DEFAULT_PORT, gps: false };
  });
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState('');

  function choose(id) {
    setSel({ id: Number(id), gps: false });
    try {
      localStorage.setItem(PORT_KEY, String(id));
      localStorage.removeItem(GPS_KEY);
    } catch {
      /* storage blocked */
    }
  }

  async function locate() {
    setLocating(true);
    setGpsError('');
    try {
      const pos = await getPosition();
      const near = nearestPort(pos.lat, pos.lng);
      const next = { id: near.port.id, km: Math.round(near.km), gps: true };
      setSel(next);
      try {
        localStorage.setItem(GPS_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked */
      }
    } catch (e) {
      setGpsError(e?.message === 'denied' ? 'denied' : 'failed');
    } finally {
      setLocating(false);
    }
  }

  return { port: portById(sel.id), km: sel.km, gps: sel.gps, choose, locate, locating, gpsError };
}

// "Is Marsa Plus active for me?" read from the user's own row (RLS)
export function usePlus(userId) {
  const [plus, setPlus] = useState({ active: false, until: null, loading: !!userId });
  useEffect(() => {
    if (!userId) {
      setPlus({ active: false, until: null, loading: false });
      return undefined;
    }
    let live = true;
    supabase
      .from('plus_subscriptions')
      .select('expires_at')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        const until = data?.expires_at ? new Date(data.expires_at) : null;
        setPlus({ active: !!until && until > new Date(), until, loading: false });
      });
    return () => {
      live = false;
    };
  }, [userId]);
  return plus;
}

// Compass point a wind or wave comes from (8 directions) -> i18n key suffix
const DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
export const dirKey = (deg) => (deg == null ? null : DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]);
export const PORTS_LIST = PORTS;
// Current local hour stamp in Algeria ("YYYY-MM-DDTHH:MM")
export const nowStamp = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 16);
