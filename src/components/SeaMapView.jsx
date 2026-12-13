import { useEffect, useMemo, useRef, useState } from 'react';
import { toward } from '../lib/seaMap';
import { PLACES, MIN_Z } from '../lib/seaPlaces';

// A small map of the Algerian sea drawn in SVG: coastlines from Marsa's server, no map service abroad.
// One finger pans, two fingers (or the wheel) zoom, a tap picks a point, a long press asks to save a spot.
// The projection is equirectangular around 36.5° N (fine at this scale): x = lon·cos(36.5°), y = −lat.

const K = Math.cos((36.5 * Math.PI) / 180);
const START = { lon: 3.0, lat: 36.9, z: 48 }; // z = pixels per degree of latitude
const Z_MIN = 30;
const Z_MAX = 900;
const LONG_MS = 600;

function ringPath(ring, proj) {
  let d = '';
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = proj(ring[i][0], ring[i][1]);
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

const ARROW = 'M0 9V-9M-4-4L0-9L4-4';

export default function SeaMapView({ coast, grid, step, layer, center, picked, spots, me, onTap, onLongPress, labels, lang }) {
  const box = useRef(null);
  const [size, setSize] = useState({ w: 390, h: 600 });
  const [view, setView] = useState(START);
  const ptrs = useRef(new Map());
  const gest = useRef(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // recentre when asked (my position, a spot)
  useEffect(() => {
    if (center) setView((v) => ({ lon: center.lon, lat: center.lat, z: Math.max(v.z, center.z || v.z) }));
  }, [center]);

  const proj = useMemo(() => {
    const { w, h } = size;
    return (lon, lat) => [(lon - view.lon) * K * view.z + w / 2, (view.lat - lat) * view.z + h / 2];
  }, [size, view]);
  const unproj = (x, y) => [view.lon + (x - size.w / 2) / (K * view.z), view.lat - (y - size.h / 2) / view.z];

  const land = useMemo(() => (coast?.rings || []).map((r) => ringPath(r, proj)).join(''), [coast, proj]);

  // ---- gestures ----
  const local = (e) => {
    const r = box.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e) => {
    box.current.setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, local(e));
    const pts = [...ptrs.current.values()];
    if (pts.length === 1) {
      const [x, y] = pts[0];
      gest.current = { kind: 'pan', x, y, view, moved: false, t: Date.now() };
      gest.current.timer = setTimeout(() => {
        if (gest.current && !gest.current.moved && ptrs.current.size === 1) {
          gest.current.long = true;
          const [lon, lat] = unproj(x, y);
          onLongPress?.({ lat, lon });
        }
      }, LONG_MS);
    } else if (pts.length === 2) {
      clearTimeout(gest.current?.timer);
      const [[x1, y1], [x2, y2]] = pts;
      gest.current = { kind: 'pinch', dist: Math.hypot(x2 - x1, y2 - y1), mid: [(x1 + x2) / 2, (y1 + y2) / 2], view, moved: true };
    }
  };
  const move = (e) => {
    if (!ptrs.current.has(e.pointerId) || !gest.current) return;
    ptrs.current.set(e.pointerId, local(e));
    const g = gest.current;
    const pts = [...ptrs.current.values()];
    if (g.kind === 'pan' && pts.length === 1) {
      const [x, y] = pts[0];
      if (Math.hypot(x - g.x, y - g.y) > 6) {
        g.moved = true;
        clearTimeout(g.timer);
      }
      if (g.moved) setView({ ...g.view, lon: g.view.lon - (x - g.x) / (K * g.view.z), lat: g.view.lat + (y - g.y) / g.view.z });
    } else if (g.kind === 'pinch' && pts.length === 2) {
      const [[x1, y1], [x2, y2]] = pts;
      const z = Math.min(Z_MAX, Math.max(Z_MIN, (g.view.z * Math.hypot(x2 - x1, y2 - y1)) / g.dist));
      // keep the point under the fingers' midpoint still
      const [mx, my] = g.mid;
      const lon0 = g.view.lon + (mx - size.w / 2) / (K * g.view.z);
      const lat0 = g.view.lat - (my - size.h / 2) / g.view.z;
      setView({ z, lon: lon0 - (mx - size.w / 2) / (K * z), lat: lat0 + (my - size.h / 2) / z });
    }
  };
  const up = (e) => {
    const g = gest.current;
    ptrs.current.delete(e.pointerId);
    if (g) clearTimeout(g.timer);
    if (g?.kind === 'pan' && !g.moved && !g.long && ptrs.current.size === 0 && Date.now() - g.t < LONG_MS) {
      const [lon, lat] = unproj(g.x, g.y);
      onTap?.({ lat, lon });
    }
    if (ptrs.current.size === 0) gest.current = null;
  };
  const wheel = (e) => {
    const [mx, my] = local(e);
    setView((v) => {
      const z = Math.min(Z_MAX, Math.max(Z_MIN, v.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      const lon0 = v.lon + (mx - size.w / 2) / (K * v.z);
      const lat0 = v.lat - (my - size.h / 2) / v.z;
      return { z, lon: lon0 - (mx - size.w / 2) / (K * z), lat: lat0 + (my - size.h / 2) / z };
    });
  };

  // ---- layers from the grid (one value set per point and time step) ----
  const pts = grid?.points || [];
  const s = Math.min(step, Math.max(0, (grid?.steps?.length || 1) - 1));
  const inView = (x, y) => x > -20 && y > -20 && x < size.w + 20 && y < size.h + 20;
  const marks = pts.map((p) => {
    const [x, y] = proj(p.lon, p.lat);
    const [wind, windDir, wave, cur, curDir, rain] = p.v[s] || [];
    return { x, y, wind, windDir, wave, cur, curDir, rain, key: `${p.lat}_${p.lon}` };
  }).filter((m) => inView(m.x, m.y));

  const zoomBy = (f) => setView((v) => ({ ...v, z: Math.min(Z_MAX, Math.max(Z_MIN, v.z * f)) }));

  return (
    <div
      ref={box}
      className="seamap-view"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onWheel={wheel}
    >
      <svg width={size.w} height={size.h} role="img" aria-label={labels.map}>
        <rect width={size.w} height={size.h} className="seamap-sea" />
        {layer === 'wave' && marks.map((m) => m.wave != null && (
          <circle key={m.key} cx={m.x} cy={m.y} r={Math.max(10, view.z * 0.32)} className={`seamap-wave w${Math.min(4, Math.floor(m.wave / 0.6))}`} />
        ))}
        {layer === 'rain' && marks.map((m) => (m.rain ?? 0) > 0.05 && (
          <circle key={m.key} cx={m.x} cy={m.y} r={Math.min(40, 8 + m.rain * 10)} className="seamap-rain" />
        ))}
        <path d={land} className="seamap-land" />
        {layer === 'wind' && marks.map((m) => m.windDir != null && (
          <g key={m.key} transform={`translate(${m.x.toFixed(0)} ${m.y.toFixed(0)}) rotate(${toward(m.windDir)}) scale(${(0.8 + Math.min(1.2, (m.wind || 0) / 30)).toFixed(2)})`}>
            <path d={ARROW} className={`seamap-arrow ${m.wind >= 35 ? 'strong' : m.wind >= 20 ? 'mid' : ''}`} />
          </g>
        ))}
        {layer === 'current' && marks.map((m) => m.curDir != null && (
          <g key={m.key} transform={`translate(${m.x.toFixed(0)} ${m.y.toFixed(0)}) rotate(${m.curDir}) scale(${(0.8 + Math.min(1.2, (m.cur || 0) / 1.5)).toFixed(2)})`}>
            <path d={ARROW} className="seamap-arrow current" />
          </g>
        ))}
        {PLACES.map((pl) => {
          if (view.z < MIN_Z[pl.tier]) return null;
          const [x, y] = proj(pl.lon, pl.lat);
          return inView(x, y) && (
            <g key={pl.fr} transform={`translate(${x.toFixed(0)} ${y.toFixed(0)})`} pointerEvents="none">
              <circle r="3.5" className="seamap-place" />
              <text y="15" textAnchor="middle" className={`seamap-place-label${pl.tier === 1 ? ' big' : ''}`}>{lang === 'ar' ? pl.ar : pl.fr}</text>
            </g>
          );
        })}
        {(spots || []).map((sp) => {
          const [x, y] = proj(sp.lon, sp.lat);
          return inView(x, y) && (
            <g key={sp.id} transform={`translate(${x.toFixed(0)} ${y.toFixed(0)})`}>
              <circle r="6" className="seamap-spot" />
              <text y="-12" textAnchor="middle" className="seamap-spot-label">{sp.name}</text>
            </g>
          );
        })}
        {me && (() => {
          const [x, y] = proj(me.lon, me.lat);
          return <g transform={`translate(${x.toFixed(0)} ${y.toFixed(0)})`}><circle r="16" className="seamap-me-halo" /><circle r="7" className="seamap-me" /></g>;
        })()}
        {picked && (() => {
          const [x, y] = proj(picked.lon, picked.lat);
          return (
            <g transform={`translate(${x.toFixed(0)} ${y.toFixed(0)})`}>
              <path d="M0 0C-3-10-12-14-12-24a12 12 0 0 1 24 0C12-14 3-10 0 0z" className="seamap-pin" />
              <circle cy="-24" r="4.5" fill="#fff" />
            </g>
          );
        })()}
      </svg>
      {!coast && <div className="seamap-loading">{labels.loading}</div>}
      <div className="seamap-zoom">
        <button type="button" className="iconbtn" aria-label={labels.zoomIn} onPointerDown={(e) => e.stopPropagation()} onClick={() => zoomBy(1.6)}>+</button>
        <button type="button" className="iconbtn" aria-label={labels.zoomOut} onPointerDown={(e) => e.stopPropagation()} onClick={() => zoomBy(1 / 1.6)}>−</button>
      </div>
    </div>
  );
}
