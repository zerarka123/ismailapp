// Checks the sea forecast logic shared by the app and the server: node scripts/test-sea.mjs
import assert from 'node:assert/strict';
import { PORTS, nearestPort, seaLevel, shapeHours, shapeOpenMeteo, shapeTides, buildDays, verdict, sunTimes, localStamp, FREE_DAYS } from '../supabase/functions/_shared/sea.js';

// levels
assert.equal(seaLevel(0.3, 10, 15), 'calm');
assert.equal(seaLevel(0.6, 10, 15), 'moderate');
assert.equal(seaLevel(0.3, 10, 50), 'rough'); // gust 50 * 0.8 = 40 km/h
assert.equal(seaLevel(2.6, 5, 5), 'danger');
assert.equal(seaLevel(null, null, null), 'calm');

// nearest point: Bouharoun (Tipaza) -> Tipaza; Annaba city -> Annaba
assert.equal(nearestPort(36.62, 2.65).port.id, 42);
assert.equal(nearestPort(36.90, 7.76).port.id, 23);
assert.equal(new Set(PORTS.map((p) => p.id)).size, PORTS.length);

// Algerian time is UTC+1
assert.equal(localStamp('2026-12-01T23:00:00+00:00'), '2026-12-02T00:00');

// sunrise / sunset in Algiers on 21 June: about 05:29 / 20:11
const sun = sunTimes('2026-06-21', 36.75, 3.06);
const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
assert.ok(Math.abs(mins(sun.rise) - mins('05:29')) <= 5, `sunrise ${sun.rise}`);
assert.ok(Math.abs(mins(sun.set) - mins('20:11')) <= 5, `sunset ${sun.set}`);

// 8 days of fake Stormglass hours, starting at local midnight of 2026-12-01 (= 23:00 UTC the day before)
const start = Date.UTC(2026, 10, 30, 23);
const sg = Array.from({ length: 8 * 24 }, (_, i) => {
  const hour = (i % 24);
  const day = Math.floor(i / 24);
  const wave = day === 4 ? 3 : 0.4 + hour * 0.05; // day 4: storm
  return {
    time: new Date(start + i * 3600000).toISOString().replace('.000Z', '+00:00'),
    waveHeight: { sg: wave, noaa: wave + 0.2 },
    windSpeed: { noaa: 4 }, // no "sg": falls back to another source, 4 m/s = 14 km/h
    gust: { sg: 6 },
    airTemperature: { sg: 15 + (hour > 12 ? 3 : 0) },
    waterTemperature: { sg: 16.2 },
    waveDirection: { sg: 300 },
  };
});
const hours = shapeHours(sg);
assert.equal(hours[0].t, '2026-12-01T00:00');
assert.equal(hours[0].wind, 14);
assert.equal(hours[0].wave, 0.4);
const tides = shapeTides([{ time: '2026-12-01T06:12:00+00:00', type: 'high', height: 0.31 }]);
assert.deepEqual(tides[0], { t: '2026-12-01T07:12', type: 'high', height: 0.3 });

// Open-Meteo shape: marine + weather answers -> same hours
const omT = ['2026-12-13T00:00', '2026-12-13T01:00'];
const om = shapeOpenMeteo(
  { hourly: { time: omT, wave_height: [0.94, 1.52], wave_direction: [350, 10], wave_period: [6, 7], ocean_current_velocity: [1.852, 3.704], ocean_current_direction: [90, 100], sea_surface_temperature: [17.2, 17.1] } },
  { hourly: { time: omT, wind_speed_10m: [12.4, 36], wind_direction_10m: [200, 210], wind_gusts_10m: [20, 40], temperature_2m: [14.6, 14], pressure_msl: [1018.4, 1018], precipitation: [0, 0.34], visibility: [24000, 18000] } },
);
assert.equal(om[0].t, '2026-12-13T00:00');
assert.equal(om[0].wave, 0.9);
assert.equal(om[0].wind, 12);
assert.equal(om[0].cur, 1); // 1.852 km/h = 1 knot
assert.equal(om[0].pressure, 1018);
assert.equal(om[0].vis, 24);
assert.equal(om[1].rain, 0.3);
assert.equal(om[0].level, 'moderate');
assert.equal(om[1].level, 'rough');
assert.equal(shapeOpenMeteo(null, null).length, 0);

const port = PORTS.find((p) => p.id === 42);
const free = buildDays(hours, tides, port, { plus: false, today: '2026-12-01' });
assert.equal(free.length, 7);
assert.equal(free.filter((d) => !d.locked).length, FREE_DAYS);
assert.equal(free[0].tides.length, 1);
assert.equal(free[0].hours.length, 24);
assert.deepEqual(Object.keys(free[4]).sort(), ['date', 'level', 'locked']); // locked: no numbers...
assert.equal(free[4].level, 'danger'); // ...but the danger warning is still shown
assert.equal(free[0].tMin, 15);
assert.equal(free[0].tMax, 18);
const plus = buildDays(hours, tides, port, { plus: true, today: '2026-12-01' });
assert.ok(plus.every((d) => !d.locked));
assert.equal(plus[4].waveMax, 3);

// advice: calm morning, waves reach 1.25 m at hour 17 -> "go until 17:00"
const v = verdict(hours, '2026-12-01T05:20');
assert.equal(v.kind, 'go_until');
assert.equal(v.at, '17:00');
// during the storm day -> stay or wait
const v2 = verdict(hours, '2026-12-05T02:00');
assert.ok(v2.kind === 'stay' || v2.kind === 'wait_until');

console.log('sea: all checks passed', sun);
