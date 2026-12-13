import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { layers as baseLayers, namedFlavor } from '@protomaps/basemaps';
import { SUPABASE_URL } from '../supabase';
import { PLACES, MIN_Z } from '../lib/seaPlaces';
import { legendOf, isobars, FIELD, seaMask, neighbours, buildFields, sample, isSea, tintImage, TINT_ALPHA, FW, FH, merc, unmerc } from '../lib/seaField';

// The professional sea map: OpenStreetMap base map (Protomaps, one file on Marsa's own server) drawn by MapLibre, and
// on top of it the sea layers drawn like in the promo video (moving wind streaks, wave crests, pulsing current arrows,
// colour wash). Same props as SeaMapView, which stays as the fallback when WebGL or the map file is not available.

const TILES = `${SUPABASE_URL}/geo/algeria.pmtiles`;
const BOUNDS = [[-4.2, 33.6], [10.6, 39.9]];
const START = { center: [3.0, 36.9], zoom: 5.5 };
const LONG_MS = 600;
const PI2 = Math.PI * 2;

let protocolReady = false;
function ensureProtocol() {
  if (protocolReady) return;
  maplibregl.setWorkerUrl(workerUrl); // the bundler moves the library, so its worker file is given explicitly
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  protocolReady = true;
}

// dark navy look, close to the video
function flavor() {
  return {
    ...namedFlavor('dark'),
    background: '#082640', water: '#082640', earth: '#3a5b74',
    buildings: '#46687f', boundaries: '#5f86a6',
    park_a: '#40627b', park_b: '#40627b', wood_a: '#40627b', wood_b: '#40627b', scrub_a: '#40627b', scrub_b: '#40627b',
    sand: '#4c7088', beach: '#4c7088', industrial: '#35566e', school: '#35566e', hospital: '#35566e', zoo: '#35566e', pedestrian: '#456781',
    landcover: { barren: '#3a5b74', farmland: '#3d5f78', forest: '#40627b', glacier: '#3a5b74', grassland: '#3d5f78', scrub: '#40627b', urban_area: '#456781' },
  };
}
function style() {
  return {
    version: 8,
    sources: { protomaps: { type: 'vector', url: `pmtiles://${TILES}`, attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>' } },
    layers: baseLayers('protomaps', flavor(), { lang: 'en' }).filter((l) => l.type !== 'symbol'), // names are drawn by Marsa (Arabic shaping)
  };
}

function hash(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
const zoomOfPx = (z) => Math.log2((z * Math.cos((36.5 * Math.PI) / 180) * 360) / 256); // old "pixels per degree" -> zoom

const el = (cls, html = '') => {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  return d;
};
const PIN = '<svg width="28" height="38" viewBox="-14 -38 28 38"><path d="M0 0C-3-10-12-14-12-24a12 12 0 0 1 24 0C12-14 3-10 0 0z" fill="#e8730c" stroke="#fff" stroke-width="2.5"/><circle cy="-24" r="4.5" fill="#fff"/></svg>';

export default function SeaMapPro({ coast, grid, step, layer, center, picked, spots, me, onTap, onLongPress, labels, lang, onFail }) {
  const box = useRef(null);
  const S = useRef({}); // everything the animation loop needs, kept out of React state
  const [key, setKey] = useState(null); // colour key shown at the side
  const cb = useRef({});
  cb.current = { onTap, onLongPress, onFail };

  // ---- map ----
  useEffect(() => {
    let map;
    try {
      ensureProtocol();
      map = new maplibregl.Map({
        container: box.current, style: style(), center: START.center, zoom: START.zoom, minZoom: 4.5, maxZoom: 14,
        maxBounds: BOUNDS, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true }, fadeDuration: 0,
      });
    } catch (e) {
      cb.current.onFail?.(e);
      return undefined;
    }
    map.touchZoomRotate.disableRotation();
    const s = S.current;
    s.map = map;
    let failed = 0;
    map.on('error', (e) => {
      if (e?.sourceId === 'protomaps' && ++failed >= 3 && !s.loaded) cb.current.onFail?.(e.error);
    });
    map.on('load', () => { s.loaded = true; });
    // tap and long press
    let timer = null;
    let down = null;
    const cancel = () => { clearTimeout(timer); timer = null; down = null; };
    map.on('mousedown', (e) => { down = e; timer = setTimeout(() => { cb.current.onLongPress?.({ lat: e.lngLat.lat, lon: e.lngLat.lng }); down = null; s.swallow = true; }, LONG_MS); });
    map.on('touchstart', (e) => { if (e.points?.length > 1) return cancel(); down = e; timer = setTimeout(() => { cb.current.onLongPress?.({ lat: e.lngLat.lat, lon: e.lngLat.lng }); down = null; s.swallow = true; }, LONG_MS); });
    map.on('movestart', cancel);
    map.on('click', (e) => {
      cancel();
      if (s.swallow) { s.swallow = false; return; }
      cb.current.onTap?.({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });
    // overlay canvas, right above the map canvas (markers come after it, so they stay on top)
    const cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    map.getCanvasContainer().insertBefore(cv, map.getCanvas().nextSibling);
    s.cv = cv;
    return () => {
      cancelAnimationFrame(s.raf);
      s.stop = true;
      s.markers?.forEach((m) => m.remove());
      map.remove();
      S.current = {};
    };
  }, []);

  // ---- sea mask and neighbour weights (when the coast or the grid arrives) ----
  useEffect(() => { S.current.mask = coast?.rings ? seaMask(coast) : null; S.current.coast = coast; }, [coast]);
  useEffect(() => {
    const s = S.current;
    s.points = grid?.points || [];
    s.nb = s.points.length ? neighbours(s.points) : null;
    s.dirty = true;
  }, [grid]);
  // fields + colour wash for the chosen time step and layer
  useEffect(() => {
    const s = S.current;
    s.layer = layer;
    s.step = Math.min(step, Math.max(0, (grid?.steps?.length || 1) - 1));
    s.dirty = true;
  }, [layer, step, grid]);

  // ---- animation ----
  useEffect(() => {
    const s = S.current;
    const ctx = () => s.cv.getContext('2d');
    let last = 0;
    const loop = (now) => {
      s.raf = requestAnimationFrame(loop);
      if (s.stop || !s.map || !s.cv) return;
      if (now - last < 32) return; // about 30 images per second
      last = now;
      frame(now / 1000);
    };
    const refresh = () => {
      s.dirty = false;
      if (!s.nb || !s.points?.length) { s.F = null; return; }
      s.F = buildFields(s.points, s.step, s.nb);
      if (s.mask) { const lg = legendOf(s.layer, s.F, s.mask); setKey({ layer: s.layer, unit: lg.unit, lo: lg.lo, hi: lg.hi, stops: Array.from({ length: 9 }, (_, k) => { const c = lg.colorAt(1 - k / 8); return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0.25, c[3]).toFixed(2)})`; }).join(',') }); }
      s.tint = null;
      s.iso = s.mask && s.layer === 'pressure' ? isobars(s.F, s.mask) : null;
      if (!s.mask) return;
      const off = document.createElement('canvas');
      off.width = FW; off.height = FH;
      off.getContext('2d').putImageData(tintImage(s.layer, s.F, s.mask), 0, 0);
      s.tint = off;
    };
    const frame = (t) => {
      const map = s.map;
      const cvs = s.cv;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = map.getContainer().clientWidth;
      const H = map.getContainer().clientHeight;
      if (cvs.width !== Math.round(W * dpr) || cvs.height !== Math.round(H * dpr)) { cvs.width = Math.round(W * dpr); cvs.height = Math.round(H * dpr); cvs.style.width = `${W}px`; cvs.style.height = `${H}px`; }
      const g = ctx();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      if (s.dirty) refresh();
      const zoom = map.getZoom();
      // place names by zoom tier (px per degree of latitude ~ same scale as before)
      const pxDeg = (256 * 2 ** zoom) / 360 / Math.cos((36.5 * Math.PI) / 180);
      if (s.placeEls) s.placeEls.forEach((p) => { p.el.style.display = pxDeg >= MIN_Z[p.tier] ? '' : 'none'; });
      if (!s.F || !s.mask) return;
      const P = (lon, lat) => { const p = map.project([lon, lat]); return [p.x, p.y]; };
      // colour wash
      if (s.tint) {
        const [x0, y0] = P(FIELD.lon0, FIELD.lat1);
        const [x1, y1] = P(FIELD.lon1, FIELD.lat0);
        g.save(); g.globalAlpha = TINT_ALPHA[s.layer] ?? 0.6; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        g.drawImage(s.tint, x0, y0, x1 - x0, y1 - y0); g.restore();
      }
      const b = map.getBounds();
      const west = b.getWest(), east = b.getEast(), south = b.getSouth(), north = b.getNorth();
      const inView = (lon, lat) => lon > west && lon < east && lat > south && lat < north;
      const F = s.F;
      g.lineCap = 'round'; g.lineJoin = 'round';
      if (s.layer === 'wind') {
        // moving white streaks that follow the wind (same idea as the video)
        const life = 2.4, N = 5200, cap = Math.max(380, Math.min(900, Math.round((W * H) / 520)));
        let drawn = 0;
        g.lineWidth = 2;
        for (let i = 0; i < N && drawn < cap; i++) {
          const tt = t + hash(i * 7 + 3) * life, k = Math.floor(tt / life), age = tt - k * life;
          const lon = FIELD.lon0 + hash(i * 131 + k * 977 + 11) * (FIELD.lon1 - FIELD.lon0);
          const lat = unmerc(merc(FIELD.lat0) + hash(i * 53 + k * 613 + 5) * (merc(FIELD.lat1) - merc(FIELD.lat0)));
          if (!inView(lon, lat) || !isSea(s.mask, lon, lat)) continue;
          const u = sample(F.wu, lon, lat), v = sample(F.wv, lon, lat), sp = Math.hypot(u, v);
          if (sp < 1) continue;
          const [px, py] = P(lon, lat);
          const f = 1.7; // px per (km/h) per second
          const a1 = Math.max(0, age - 0.55);
          const x1 = px + u * f * age, y1 = py - v * f * age, x0 = px + u * f * a1, y0 = py - v * f * a1;
          g.strokeStyle = `rgba(255,255,255,${0.8 * Math.sin((Math.PI * age) / life)})`;
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
          drawn++;
        }
      } else if (s.layer === 'rain') {
        g.strokeStyle = 'rgba(200,220,255,0.7)'; g.lineWidth = 2;
        for (let i = 0; i < 700; i++) {
          const x = hash(i * 17 + 1) * W, y = (hash(i * 29 + 2) * H + t * 260 + hash(i) * 100) % H;
          const ll = map.unproject([x, y]);
          if (!isSea(s.mask, ll.lng, ll.lat) || sample(F.rain, ll.lng, ll.lat) < 0.3) continue;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x - 5, y + 16); g.stroke();
        }
      } else if (s.layer === 'current') {
        const step = 54;
        g.lineWidth = 2;
        for (let y = step / 2; y < H; y += step) {
          for (let x = step / 2; x < W; x += step) {
            const ll = map.unproject([x, y]);
            if (!isSea(s.mask, ll.lng, ll.lat)) continue;
            const cu = sample(F.cu, ll.lng, ll.lat), cvv = sample(F.cv, ll.lng, ll.lat), st = Math.hypot(cu, cvv);
            if (st < 0.04) continue;
            const ang = Math.atan2(-cvv, cu), len = 6 + Math.min(1.6, st) * 9, pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(x * 0.045 - t * 4.2 + y * 0.01));
            g.save(); g.translate(x, y); g.rotate(ang); g.strokeStyle = `rgba(220,255,245,${pulse})`;
            g.beginPath(); g.moveTo(-len, 0); g.lineTo(len, 0); g.moveTo(len - 5, -4); g.lineTo(len, 0); g.lineTo(len - 5, 4); g.stroke(); g.restore();
          }
        }
      } else if (s.layer === 'pressure' && s.iso) {
        // isobars (every 1 or 2 hPa), the value written along each line a few times
        g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.6;
        g.font = '700 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const [lv, segs] of s.iso) {
          g.beginPath();
          for (let k = 0; k < segs.length; k += 4) {
            if (!inView(segs[k], segs[k + 1]) && !inView(segs[k + 2], segs[k + 3])) continue;
            const [x0, y0] = P(segs[k], segs[k + 1]);
            const [x1, y1] = P(segs[k + 2], segs[k + 3]);
            g.moveTo(x0, y0); g.lineTo(x1, y1);
          }
          g.stroke();
          const n = segs.length / 4;
          for (const f of [0.2, 0.5, 0.8]) {
            const k = Math.floor(n * f) * 4;
            if (!inView(segs[k], segs[k + 1])) continue;
            const [x, y] = P(segs[k], segs[k + 1]);
            const tx = String(lv);
            g.fillStyle = 'rgba(8,38,64,0.85)'; g.fillRect(x - 15, y - 8, 30, 16);
            g.fillStyle = '#fff'; g.fillText(tx, x, y + 0.5);
          }
        }
      } else if (s.layer === 'wave') {
        // crests drift the way the wind blows (the grid has no wave direction)
        const step = 48;
        g.lineWidth = 2;
        for (let y = -step; y < H + step; y += step) {
          for (let x = -step; x < W + step; x += step) {
            const c0 = map.unproject([x + step / 2, y + step / 2]);
            const u = sample(F.wu, c0.lng, c0.lat), v = sample(F.wv, c0.lng, c0.lat);
            const dir = Math.hypot(u, v) > 1 ? Math.atan2(-v, u) : 0.5;
            const off = (t * 30) % step;
            const cx = x + step / 2 + Math.cos(dir) * off, cy = y + step / 2 + Math.sin(dir) * off;
            const ll = map.unproject([cx, cy]);
            if (!isSea(s.mask, ll.lng, ll.lat)) continue;
            const hs = sample(F.wave, ll.lng, ll.lat);
            g.save(); g.translate(cx, cy); g.rotate(dir); g.strokeStyle = 'rgba(255,255,255,0.6)';
            g.beginPath(); g.arc(-6, 0, 6 + Math.min(3, hs) * 5, -0.9, 0.9); g.stroke(); g.restore();
          }
        }
      }
      // latitude / longitude grid with the numbers on the edges (to read a position, as on a GPS)
      {
        const stepDeg = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01].find((d) => d * pxDeg * Math.cos((36.5 * Math.PI) / 180) >= 60) || 0.01;
        const dec = stepDeg >= 1 ? 0 : stepDeg >= 0.1 ? 1 : 2;
        g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.22)';
        g.font = '600 11px system-ui, sans-serif'; g.textBaseline = 'middle';
        const halo = (txt, x, y, align) => { g.textAlign = align; g.lineWidth = 3; g.strokeStyle = 'rgba(8,38,64,0.9)'; g.strokeText(txt, x, y); g.fillStyle = '#fff'; g.fillText(txt, x, y); g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.22)'; };
        const yLab = H - 112;
        for (let lat = Math.ceil(south / stepDeg) * stepDeg; lat <= north; lat += stepDeg) {
          const y = P(west, lat)[1];
          g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
          if (y > 120 && y < yLab - 10) halo(`${lat.toFixed(dec)}°N`, 6, y - 7, 'left');
        }
        for (let lon = Math.ceil(west / stepDeg) * stepDeg; lon <= east; lon += stepDeg) {
          const x = P(lon, south)[0];
          g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
          if (x > 30 && x < W - 60) halo(`${Math.abs(lon).toFixed(dec)}°${lon < 0 ? 'W' : 'E'}`, x, yLab, 'center');
        }
      }
      // coastline from the server's simplified shapes while the base map is zoomed out
      if (s.coast?.rings && zoom < 8) {
        g.strokeStyle = `rgba(160,210,240,${0.55 * Math.min(1, (8 - zoom) / 1.5)})`; g.lineWidth = 1.5;
        for (const r of s.coast.rings) {
          g.beginPath();
          r.forEach(([lo, la], i) => { const [x, y] = P(lo, la); i ? g.lineTo(x, y) : g.moveTo(x, y); });
          g.stroke();
        }
      }
    };
    s.raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(s.raf);
  }, []);

  // ---- markers: place names, spots, me, picked point ----
  useEffect(() => {
    const s = S.current;
    if (!s.map) return undefined;
    s.placeEls?.forEach((p) => p.marker.remove());
    s.placeEls = PLACES.map((pl) => {
      const e = el(`seamap-place-m${pl.tier === 1 ? ' big' : ''}`, `<i></i><span></span>`);
      e.querySelector('span').textContent = lang === 'ar' ? pl.ar : pl.fr;
      const marker = new maplibregl.Marker({ element: e, anchor: 'top' }).setLngLat([pl.lon, pl.lat]).addTo(s.map);
      return { el: e, marker, tier: pl.tier };
    });
    return () => s.placeEls?.forEach((p) => p.marker.remove());
  }, [lang]);
  useEffect(() => {
    const s = S.current;
    if (!s.map) return undefined;
    const ms = [];
    (spots || []).forEach((sp) => {
      const e = el('seamap-spot-m', '<i></i><span></span>');
      e.querySelector('span').textContent = sp.name;
      ms.push(new maplibregl.Marker({ element: e, anchor: 'center' }).setLngLat([sp.lon, sp.lat]).addTo(s.map));
    });
    if (me) ms.push(new maplibregl.Marker({ element: el('seamap-me-m', '<i></i><b></b>'), anchor: 'center' }).setLngLat([me.lon, me.lat]).addTo(s.map));
    if (picked) ms.push(new maplibregl.Marker({ element: el('seamap-pin-m', PIN), anchor: 'bottom' }).setLngLat([picked.lon, picked.lat]).addTo(s.map));
    return () => ms.forEach((m) => m.remove());
  }, [spots, me, picked]);

  // ---- recentre when asked ----
  useEffect(() => {
    if (center && S.current.map) S.current.map.easeTo({ center: [center.lon, center.lat], zoom: Math.max(S.current.map.getZoom(), zoomOfPx(center.z || 60)), duration: 600 });
  }, [center]);

  const zoomBy = (f) => S.current.map?.easeTo({ zoom: S.current.map.getZoom() + Math.log2(f), duration: 250 });
  return (
    <div className="seamap-view seamap-pro">
      <div ref={box} className="seamap-gl" aria-label={labels.map} role="application" />
      {key && (
        <div className="seamap-key" aria-hidden="true">
          <b>{labels.layerName?.[key.layer]}</b>
          <div className="seamap-key-row">
            <div className="seamap-key-bar" style={{ background: `linear-gradient(to bottom, ${key.stops})` }} />
            <div className="seamap-key-ticks" dir="ltr">
              {[1, 0.75, 0.5, 0.25, 0].map((f) => {
                const v = key.lo + (key.hi - key.lo) * f;
                const txt = key.hi - key.lo > 20 ? Math.round(v) : key.hi - key.lo > 4 ? v.toFixed(0) : v.toFixed(1);
                return <span key={f}>{txt}</span>;
              })}
            </div>
          </div>
          <i>{key.unit === 'kn' ? labels.kn : key.unit}</i>
        </div>
      )}
      <div className="seamap-zoom">
        <button type="button" className="iconbtn" aria-label={labels.zoomIn} onClick={() => zoomBy(1.6)}>+</button>
        <button type="button" className="iconbtn" aria-label={labels.zoomOut} onClick={() => zoomBy(1 / 1.6)}>−</button>
      </div>
    </div>
  );
}
