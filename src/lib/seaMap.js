import { useCallback, useEffect, useState } from 'react';
import { supabase, SUPABASE_URL } from '../supabase';
import { CACHE_PREFIX } from './sea';
import { cellOf, inSeaBox } from '../../supabase/functions/_shared/sea.js';

export { inSeaBox };

// Marine weather map. Everything comes from Marsa's server in Algeria:
//  - the base map (coastlines) from /geo/coast.json, built on the server from Natural Earth (scripts/server)
//  - the map layers (wind, waves, currents, rain on a coarse grid) from the sea-grid function
//  - the forecast of a tapped point from sea-forecast, with the point rounded to its ~5 km cell ON THE PHONE
// Saved spots stay on the phone (localStorage); they are never sent to the server as such.

const COAST_KEY = 'marsa.coast1';
const SPOTS_KEY = 'marsa.spots1';
const GRID_MS = 60 * 60 * 1000;

const readJson = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const writeJson = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full or blocked: keep it in memory */
  }
};

export function useCoast() {
  const [coast, setCoast] = useState(() => readJson(COAST_KEY));
  useEffect(() => {
    if (coast?.rings) return;
    let off = false;
    fetch(`${SUPABASE_URL}/geo/coast.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (off || !c?.rings) return;
        writeJson(COAST_KEY, c);
        setCoast(c);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [coast]);
  return coast;
}

// 48 hours for everyone, all the days with Marsa Plus: kept per account, under the prefix that clearSeaCache()
// empties when Plus starts or ends.
export function useSeaGrid(userId) {
  const key = `${CACHE_PREFIX}grid.${userId || 'anon'}`;
  const [grid, setGrid] = useState(() => readJson(key)?.data || null);
  useEffect(() => {
    const cached = readJson(key);
    if (cached?.data) setGrid(cached.data);
    if (cached && Date.now() - cached.t < GRID_MS) return;
    let off = false;
    supabase.functions
      .invoke('sea-grid', { body: {} })
      .then(({ data }) => {
        if (off || !data?.points) return;
        if (data.points.length) writeJson(key, { t: Date.now(), data });
        setGrid(data);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [key]);
  return grid;
}

// Forecast of one point of the map. The exact point stays on the phone: only its cell centre is sent.
export function usePointForecast(point) {
  const [state, setState] = useState({ data: null, loading: false, error: null });
  const key = point ? cellOf(point.lat, point.lon).id : null;
  const load = useCallback(async () => {
    if (!point) return;
    const cell = cellOf(point.lat, point.lon);
    setState((s) => ({ ...s, loading: true, error: null }));
    const { data, error } = await supabase.functions.invoke('sea-forecast', { body: { lat: cell.lat, lon: cell.lon } });
    if (data?.days) return setState({ data, loading: false, error: null });
    let code = 'unavailable';
    try {
      const body = error?.context ? await error.context.json() : data;
      if (body?.error === 'land' || body?.error === 'out_of_area') code = body.error;
    } catch {
      /* keep 'unavailable' */
    }
    setState({ data: null, loading: false, error: code });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    setState({ data: null, loading: false, error: null });
    load();
  }, [load]);
  return { ...state, reload: load };
}

// ---- saved spots (on this phone only) ----
export function useSpots() {
  const [spots, setSpots] = useState(() => readJson(SPOTS_KEY) || []);
  const save = (list) => {
    setSpots(list);
    writeJson(SPOTS_KEY, list);
  };
  return {
    spots,
    add: (s) => save([{ id: `${Date.now()}`, ...s }, ...spots].slice(0, 50)),
    remove: (id) => save(spots.filter((s) => s.id !== id)),
  };
}

// ---- small maths for the cards ----
// Where a wind "from" direction goes (arrows on the map point where the air moves)
export const toward = (fromDeg) => (fromDeg == null ? null : (fromDeg + 180) % 360);
// Smallest angle between two directions, 0..180
export const angleGap = (a, b) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
};
// Wind against current: the air goes one way, the water the other -> short, steep sea
export const windAgainstCurrent = (h) =>
  h && h.windDir != null && h.curDir != null && (h.wind ?? 0) >= 15 && (h.cur ?? 0) >= 0.4 && angleGap(toward(h.windDir), h.curDir) >= 120;
// Beaufort force from km/h
const BF = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
export const beaufort = (kmh) => (kmh == null ? null : BF.findIndex((x) => kmh < x) === -1 ? 12 : BF.findIndex((x) => kmh < x));
// "36.71° N · 2.37° E"
export const fmtPos = (lat, lon) => `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'} · ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
