// Sea forecast logic shared by the server (supabase/functions/sea-forecast) and the app (src/lib/sea.js).
// Plain JavaScript with no imports, so Deno (edge function), Vite (app) and Node (tests) can all load it.

// One point at sea in front of each coastal wilaya (wilaya id = official code). Points on land return no wave data,
// so the app never sends the phone's position: it picks the nearest of these points on the phone and sends its id.
export const PORTS = [
  { id: 13, ar: 'الغزوات', fr: 'Ghazaouet', lat: 35.13, lon: -1.87 },
  { id: 46, ar: 'بني صاف', fr: 'Béni Saf', lat: 35.33, lon: -1.40 },
  { id: 31, ar: 'وهران', fr: 'Oran', lat: 35.76, lon: -0.62 },
  { id: 27, ar: 'مستغانم', fr: 'Mostaganem', lat: 35.97, lon: 0.06 },
  { id: 2, ar: 'تنس', fr: 'Ténès', lat: 36.56, lon: 1.31 },
  { id: 42, ar: 'تيبازة', fr: 'Tipaza', lat: 36.63, lon: 2.43 },
  { id: 16, ar: 'الجزائر', fr: 'Alger', lat: 36.81, lon: 3.07 },
  { id: 35, ar: 'بومرداس', fr: 'Boumerdès', lat: 36.80, lon: 3.53 },
  { id: 15, ar: 'أزفون', fr: 'Azeffoun', lat: 36.92, lon: 4.42 },
  { id: 6, ar: 'بجاية', fr: 'Béjaïa', lat: 36.78, lon: 5.12 },
  { id: 18, ar: 'جيجل', fr: 'Jijel', lat: 36.85, lon: 5.77 },
  { id: 21, ar: 'سكيكدة', fr: 'Skikda', lat: 36.93, lon: 6.92 },
  { id: 23, ar: 'عنابة', fr: 'Annaba', lat: 36.93, lon: 7.80 },
  { id: 36, ar: 'القالة', fr: 'El Kala', lat: 36.93, lon: 8.45 },
];
export const DEFAULT_PORT = 16;

// Free points on the map: the Algerian sea area, and a grid of cells of CELL degrees (about 5 km). A point is
// rounded to the centre of its cell before it leaves the phone, so the server never learns an exact spot, and
// everyone fishing in the same cell shares one cached forecast (and one Stormglass call).
export const SEA_BOX = { latMin: 35.0, latMax: 38.5, lonMin: -2.3, lonMax: 8.7 };
export const CELL = 0.05;
export const inSeaBox = (lat, lon) =>
  Number.isFinite(lat) && Number.isFinite(lon) &&
  lat >= SEA_BOX.latMin && lat <= SEA_BOX.latMax && lon >= SEA_BOX.lonMin && lon <= SEA_BOX.lonMax;
export function cellOf(lat, lon) {
  const snap = (x) => Math.round((Math.floor(x / CELL) * CELL + CELL / 2) * 1000) / 1000;
  const cLat = snap(lat);
  const cLon = snap(lon);
  return { id: `${cLat.toFixed(3)}_${cLon.toFixed(3)}`, lat: cLat, lon: cLon };
}

// Fixed coarse grid for the map layers (wind, currents, rain arrows): refreshed by the server every few hours.
export const GRID_STEP = 0.75;
export function gridPoints() {
  const out = [];
  for (let lat = 35.5; lat <= 38.0; lat += GRID_STEP) {
    for (let lon = -2.0; lon <= 8.5; lon += GRID_STEP) out.push({ lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });
  }
  return out;
}
// Map layers: a step every 3 hours for the first FREE_MAP_HOURS, then every 6 hours (Marsa Plus only).
// all = openMeteoHours(grid); a point without data at a step gets nulls, never zeros.
export const FREE_MAP_HOURS = 48;
export function buildGrid(grid, all, now = Date.now()) {
  const from = localStamp(new Date(now).toISOString()).slice(0, 13);
  const sea = grid
    .map((p, k) => ({ p, at: new Map(all[k].filter((h) => h.t.slice(0, 13) >= from).map((h) => [h.t, h])) }))
    .filter((x) => [...x.at.values()].slice(0, FREE_MAP_HOURS).some((h) => h.wave != null)); // the others are on land
  const times = [...new Set(sea.flatMap((x) => [...x.at.keys()]))].sort().filter((_, i) => i % (i < FREE_MAP_HOURS ? 3 : 6) === 0);
  // a step known for less than half of the points is not worth showing
  const steps = times.filter((t) => sea.filter((x) => x.at.has(t)).length * 2 >= sea.length);
  const points = sea.map(({ p, at }) => ({ lat: p.lat, lon: p.lon, v: steps.map((t) => {
    const h = at.get(t) || {};
    return [h.wind, h.windDir, h.wave, h.cur, h.curDir, h.rain, h.pressure, h.temp].map((x) => x ?? null);
  }) }));
  return { steps, points };
}
// what everyone gets: the first FREE_MAP_HOURS
export function freeGrid({ steps, points }) {
  const end = steps.length ? Date.parse(`${steps[0].slice(0, 16)}:00Z`) + FREE_MAP_HOURS * 3600e3 : 0;
  const n = steps.filter((t) => Date.parse(`${t.slice(0, 16)}:00Z`) < end).length;
  return { steps: steps.slice(0, n), points: points.map((p) => ({ ...p, v: p.v.slice(0, n) })) };
}
export const portById = (id) => PORTS.find((p) => p.id === Number(id)) || null;

// Days shown, and how many of them are open without Marsa Plus (today + tomorrow).
export const FORECAST_DAYS = 15;
// Up to NEAR_DAYS the best mix of models is used. After that the wave models of that mix stop (day 9-10), so the
// rest comes from two long-range models, NOAA GFS Wave (waves, swell) and ECMWF (wind, gusts), less precise: the
// app says so. Not GFS for the wind: its gusts come out below its own wind more than half of the time.
export const NEAR_DAYS = 8;
export const FREE_DAYS = 2;
// Algeria is UTC+1 all year (no summer time).
const TZ_OFFSET_MS = 60 * 60 * 1000;

// Great-circle distance in km
export function distanceKm(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export function nearestPort(lat, lon) {
  let best = null;
  for (const p of PORTS) {
    const d = distanceKm(lat, lon, p.lat, p.lon);
    if (!best || d < best.km) best = { port: p, km: d };
  }
  return best;
}

// Sea state for small boats, from wave height (m) and wind (km/h), gusts counted at 80 %.
export function seaLevel(wave, wind, gust) {
  const w = wave ?? 0;
  const v = Math.max(wind ?? 0, (gust ?? 0) * 0.8);
  if (w >= 2.5 || v >= 50) return 'danger';
  if (w >= 1.25 || v >= 35) return 'rough';
  if (w >= 0.5 || v >= 20) return 'moderate';
  return 'calm';
}
const RANK = { calm: 0, moderate: 1, rough: 2, danger: 3 };
export const worse = (a, b) => (RANK[a] >= RANK[b] ? a : b);
export const isGo = (level) => level === 'calm' || level === 'moderate';

// Stormglass gives one value per source; "sg" is its own pick of the best source for that point.
const SOURCES = ['sg', 'ecmwf', 'meteo', 'icon', 'dwd', 'noaa', 'meto'];
function pick(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  for (const s of SOURCES) if (typeof v[s] === 'number') return v[s];
  const any = Object.values(v).find((x) => typeof x === 'number');
  return any ?? null;
}
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const r0 = (x) => (x == null ? null : Math.round(x));
const kmh = (ms) => (ms == null ? null : Math.round(ms * 3.6));

// "2026-12-01T05:00:00+00:00" -> local "2026-12-01T06:00"
export function localStamp(iso) {
  const d = new Date(new Date(iso).getTime() + TZ_OFFSET_MS);
  return d.toISOString().slice(0, 16);
}
export function localToday(now = Date.now()) {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

// Stormglass "hours" -> compact hours in Algerian time
export function shapeHours(sgHours) {
  return (sgHours || []).map((h) => {
    const wave = r1(pick(h.waveHeight));
    const wind = kmh(pick(h.windSpeed));
    const gust = kmh(pick(h.gust));
    return {
      t: localStamp(h.time),
      wave,
      waveDir: r0(pick(h.waveDirection)),
      period: r0(pick(h.wavePeriod)),
      swell: r1(pick(h.swellHeight)),
      swellDir: r0(pick(h.swellDirection)),
      swellPeriod: r0(pick(h.swellPeriod)),
      wind,
      windDir: r0(pick(h.windDirection)),
      gust,
      temp: r0(pick(h.airTemperature)),
      water: r0(pick(h.waterTemperature)),
      pressure: r0(pick(h.pressure)),
      rain: r1(pick(h.precipitation)), // mm/h
      vis: r0(pick(h.visibility)), // km
      cur: r1(pick(h.currentSpeed) == null ? null : pick(h.currentSpeed) * 1.944), // knots
      curDir: r0(pick(h.currentDirection)), // where the water goes, degrees
      level: seaLevel(wave, wind, gust),
    };
  });
}

// ---- Open-Meteo (free for non-commercial use, data under CC BY 4.0: "Weather data by Open-Meteo.com") ----
// Two requests give everything: the marine API (waves, swell, current, sea temperature) and the forecast API (wind,
// gusts, rain, pressure, air temperature, visibility). Many points can go in one request. Times come back already in
// Algerian time ("2026-12-13T06:00"), values in the units the app uses (m, km/h, mm, hPa); current speed is km/h
// there and becomes knots here.
const OM_MARINE = 'https://marine-api.open-meteo.com/v1/marine';
const OM_WEATHER = 'https://api.open-meteo.com/v1/forecast';
const OM_MARINE_VARS = ['wave_height', 'wave_direction', 'wave_period', 'swell_wave_height', 'swell_wave_direction',
  'swell_wave_period', 'ocean_current_velocity', 'ocean_current_direction', 'sea_surface_temperature'];
const OM_WEATHER_VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'temperature_2m', 'pressure_msl',
  'precipitation', 'visibility'];
const OM_BATCH = 25; // points per request

// Open-Meteo answers with an object for one point and an array for several
const asList = (x) => (Array.isArray(x) ? x : [x]);

// marine + weather answers for ONE point -> compact hours (same shape as shapeHours)
export function shapeOpenMeteo(marine, weather) {
  const m = marine?.hourly || {};
  const w = weather?.hourly || {};
  const times = m.time || w.time || [];
  const at = (o, k, i) => (o[k] && typeof o[k][i] === 'number' ? o[k][i] : null);
  return times.map((t, i) => {
    const wave = r1(at(m, 'wave_height', i));
    const wind = r0(at(w, 'wind_speed_10m', i));
    const gust = r0(at(w, 'wind_gusts_10m', i));
    const cur = at(m, 'ocean_current_velocity', i);
    const vis = at(w, 'visibility', i);
    return {
      t: t.slice(0, 16),
      wave,
      waveDir: r0(at(m, 'wave_direction', i)),
      period: r0(at(m, 'wave_period', i)),
      swell: r1(at(m, 'swell_wave_height', i)),
      swellDir: r0(at(m, 'swell_wave_direction', i)),
      swellPeriod: r0(at(m, 'swell_wave_period', i)),
      wind,
      windDir: r0(at(w, 'wind_direction_10m', i)),
      gust,
      temp: r0(at(w, 'temperature_2m', i)),
      water: r0(at(m, 'sea_surface_temperature', i)),
      pressure: r0(at(w, 'pressure_msl', i)),
      rain: r1(at(w, 'precipitation', i)), // mm/h
      vis: vis == null ? null : r0(vis / 1000), // km
      cur: cur == null ? null : r1(cur / 1.852), // knots
      curDir: r0(at(m, 'ocean_current_direction', i)),
      level: seaLevel(wave, wind, gust),
    };
  });
}

// The free api.open-meteo.com is for non-commercial use. Once Marsa Plus is sold, set ONE of these on the server:
//   OPEN_METEO_URL      our own Open-Meteo server (scripts/server/open-meteo.sh), e.g. http://open-meteo:8080
//   OPEN_METEO_API_KEY  a paid Open-Meteo plan
async function omGet(base, points, vars, range, extra = {}, timeout = 0) {
  const own = globalThis.Deno?.env.get('OPEN_METEO_URL');
  const key = globalThis.Deno?.env.get('OPEN_METEO_API_KEY');
  if (own) base = own.replace(/\/+$/, '') + new URL(base).pathname;
  else if (key) {
    base = base.replace('https://', 'https://customer-');
    extra = { ...extra, apikey: key };
  }
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat).join(','),
    longitude: points.map((p) => p.lon).join(','),
    hourly: vars.join(','),
    ...range,
    timezone: 'Africa/Algiers',
    ...extra,
  });
  const res = await fetch(`${base}?${q}`, { signal: AbortSignal.timeout(timeout || (own ? 50000 : 25000)) });
  if (!res.ok) throw new Error(`openmeteo ${res.status} ${(await res.text()).slice(0, 200)}`);
  return asList(await res.json());
}

// points [{lat, lon}] -> one array of hours per point, in the same order. Throws if Open-Meteo fails.
// The days after NEAR_DAYS are asked for once the near ones are here, within what is left of BUDGET_MS (the edge
// function is stopped at 60 s). If they fail or are slow, the near days are returned alone (see keepFar).
const BUDGET_MS = 55000;
export async function openMeteoHours(points, days = FORECAST_DAYS, { farTimeout = 12000, now = Date.now() } = {}) {
  const started = Date.now();
  const near = { forecast_days: String(Math.min(days, NEAR_DAYS)) };
  const far = { start_date: localToday(now + NEAR_DAYS * 86400000), end_date: localToday(now + (days - 1) * 86400000) };
  const chunks = [];
  for (let i = 0; i < points.length; i += OM_BATCH) chunks.push(points.slice(i, i + OM_BATCH));
  const out = [];
  for (const chunk of chunks) {
    const [marine, weather] = await Promise.all([
      omGet(OM_MARINE, chunk, OM_MARINE_VARS, near),
      omGet(OM_WEATHER, chunk, OM_WEATHER_VARS, near, { cell_selection: 'sea' }),
    ]);
    chunk.forEach((_, j) => out.push(shapeOpenMeteo(marine[j], weather[j])));
  }
  if (days <= NEAR_DAYS) return out;
  try {
    let k = 0;
    for (const chunk of chunks) {
      const ms = Math.min(farTimeout, BUDGET_MS - (Date.now() - started));
      if (ms < 1000) break;
      const [marine, weather] = await Promise.all([
        omGet(OM_MARINE, chunk, OM_MARINE_VARS.slice(0, 6), far, { models: 'ncep_gfswave016' }, ms),
        omGet(OM_WEATHER, chunk, OM_WEATHER_VARS, far, { models: 'ecmwf_ifs025', cell_selection: 'sea' }, ms),
      ]);
      chunk.forEach((_, j) => out[k++].push(...farHours(shapeOpenMeteo(marine[j], weather[j]))));
    }
  } catch (e) {
    console.error('openmeteo far days', String(e).slice(0, 200));
  }
  return out;
}

// Long-range hours: they stop at the first hour without wave or wind, so a missing value never looks like a calm
// sea. A gust below the wind is wrong and shown as unknown.
export function farHours(hours) {
  const end = hours.findIndex((h) => h.wave == null || h.wind == null);
  return (end < 0 ? hours : hours.slice(0, end)).map((h) => {
    const gust = h.gust != null && h.gust >= h.wind ? h.gust : null;
    return { ...h, gust, level: seaLevel(h.wave, h.wind, gust) };
  });
}

// When only the near days could be refreshed, keep the far days of the previous answer behind them.
export function keepFar(hours, old) {
  const last = hours[hours.length - 1]?.t;
  if (!last || !Array.isArray(old)) return hours;
  return hours.concat(old.filter((h) => h.t > last));
}

// Stormglass tide extremes -> [{ t, type: 'high'|'low', height }]
export function shapeTides(data) {
  return (data || []).map((x) => ({ t: localStamp(x.time), type: x.type === 'high' ? 'high' : 'low', height: r1(x.height) }));
}

// Sunrise / sunset (local "HH:MM") for a date and point, NOAA approximation (±1 min), no request needed.
export function sunTimes(date, lat, lon) {
  const rad = Math.PI / 180;
  const d = new Date(`${date}T12:00:00Z`);
  const n = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
  const g = (2 * Math.PI / 365) * (n - 1);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = (Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl))) - Math.tan(lat * rad) * Math.tan(decl);
  if (cosH > 1 || cosH < -1) return { rise: null, set: null };
  const ha = Math.acos(cosH) / rad;
  const fmt = (minUtc) => {
    const m = Math.round(minUtc + TZ_OFFSET_MS / 60000 + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  return { rise: fmt(720 - 4 * (lon + ha) - eq), set: fmt(720 - 4 * (lon - ha) - eq) };
}

// Hours + tides -> days. Each day: summary (always) and, when open, its hours and tides.
// Locked days (no Plus) keep only the date and the sea level, so a danger warning is never behind the paywall.
export function buildDays(hours, tides, port, { plus = false, today = localToday() } = {}) {
  const byDay = new Map();
  for (const h of hours) {
    const day = h.t.slice(0, 10);
    if (day < today) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(h);
  }
  // a far day the model covers for less than 12 hours is not a day
  const dates = [...byDay.keys()].sort().slice(0, FORECAST_DAYS).filter((d, i) => i < NEAR_DAYS || byDay.get(d).length >= 12);
  return dates.map((date, i) => {
    const hs = byDay.get(date);
    const level = hs.reduce((lv, h) => worse(lv, h.level), 'calm');
    const open = plus || i < FREE_DAYS;
    if (!open) return { date, level, locked: true };
    const vals = (k) => hs.map((h) => h[k]).filter((x) => x != null);
    const max = (k) => (vals(k).length ? Math.max(...vals(k)) : null);
    const min = (k) => (vals(k).length ? Math.min(...vals(k)) : null);
    const sun = sunTimes(date, port.lat, port.lon);
    return {
      date,
      level,
      locked: false,
      waveMax: max('wave'),
      windMax: max('wind'),
      gustMax: max('gust'),
      tMin: min('temp'),
      tMax: max('temp'),
      water: vals('water')[0] ?? null,
      sunrise: sun.rise,
      sunset: sun.set,
      hours: hs,
      tides: (tides || []).filter((x) => x.t.slice(0, 10) === date),
    };
  });
}

// Advice for a day from the current hour on: is it a good time to go out, and until when / from when.
// Returns { now, kind: 'go_all'|'go_until'|'wait_until'|'stay', at, waveMax, windMax }
export function verdict(hours, nowStamp) {
  const next = hours.filter((h) => h.t.slice(0, 13) >= nowStamp.slice(0, 13)).slice(0, 24);
  if (!next.length) return null;
  const nowLevel = next[0].level;
  const waveMax = Math.max(...next.map((h) => h.wave ?? 0));
  const windMax = Math.max(...next.map((h) => h.wind ?? 0));
  if (isGo(nowLevel)) {
    const bad = next.find((h) => !isGo(h.level));
    return { now: nowLevel, kind: bad ? 'go_until' : 'go_all', at: bad ? bad.t.slice(11, 16) : null, waveMax, windMax };
  }
  const good = next.find((h) => isGo(h.level));
  return { now: nowLevel, kind: good ? 'wait_until' : 'stay', at: good ? good.t.slice(11, 16) : null, waveMax, windMax };
}

// Danger alerts: for a port's hours, the days (today = hours still to come, tomorrow) whose sea level is "danger",
// with the worst wave (m) and wind (km/h) of that day. Used by the sea-alert function.
export function dangerDays(hours, now = Date.now()) {
  const today = localToday(now);
  const tomorrow = localToday(now + 86400000);
  const nowStamp = localStamp(new Date(now).toISOString());
  const out = [];
  for (const [when, day] of [['today', today], ['tomorrow', tomorrow]]) {
    const hs = hours.filter((h) => h.t.slice(0, 10) === day && (when === 'tomorrow' || h.t >= nowStamp));
    const bad = hs.filter((h) => h.level === 'danger');
    if (!bad.length) continue;
    const wave = Math.max(...bad.map((h) => h.wave ?? 0));
    const wind = Math.max(...bad.map((h) => Math.max(h.wind ?? 0, Math.round((h.gust ?? 0) * 0.8))));
    out.push({ when, day, wave, wind });
  }
  return out;
}
