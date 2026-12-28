// Turns the coarse sea grid (about 36 points, one value set per time step) into smooth fields on a fine grid, and
// colours them the way the promo video does. Pure functions, no DOM: the map overlay draws with them.
//
// Grid point values: [wind km/h, wind FROM degrees, wave m, current knots, current TO degrees, rain mm/h]

export const FIELD = { lon0: -2.3, lon1: 8.7, lat0: 35.0, lat1: 38.5, d: 0.08 };
const K = Math.cos((36.5 * Math.PI) / 180);
const NEAR = 6;

const rad = Math.PI / 180;
export const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2));
export const unmerc = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / rad;

export const FW = Math.round((FIELD.lon1 - FIELD.lon0) / FIELD.d);
// rows are evenly spaced in Mercator y, so the overlay image lines up with the map exactly
const Y0 = merc(FIELD.lat1);
const Y1 = merc(FIELD.lat0);
export const FH = Math.round(((Y0 - Y1) / (rad * FIELD.d)) * 1); // about d degrees per row
export const cellLon = (i) => FIELD.lon0 + ((i + 0.5) * (FIELD.lon1 - FIELD.lon0)) / FW;
export const cellLat = (j) => unmerc(Y0 - ((j + 0.5) * (Y0 - Y1)) / FH);

// even-odd point-in-polygon over all land rings
function onLand(rings, lon, lat) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// sea mask: true where the cell is open sea
export function seaMask(coast) {
  const m = new Uint8Array(FW * FH);
  const rings = coast?.rings || [];
  for (let j = 0; j < FH; j++) {
    for (let i = 0; i < FW; i++) m[j * FW + i] = rings.length && onLand(rings, cellLon(i), cellLat(j)) ? 0 : 1;
  }
  return m;
}

// for each cell: the NEAR closest grid points and their weights (positions never change, so done once per grid)
export function neighbours(points) {
  const n = new Int16Array(FW * FH * NEAR);
  const w = new Float32Array(FW * FH * NEAR);
  const d = new Float32Array(points.length);
  const order = new Array(points.length);
  for (let j = 0; j < FH; j++) {
    for (let i = 0; i < FW; i++) {
      const lon = cellLon(i);
      const lat = cellLat(j);
      for (let k = 0; k < points.length; k++) {
        const dx = (points[k].lon - lon) * K;
        const dy = points[k].lat - lat;
        d[k] = dx * dx + dy * dy;
        order[k] = k;
      }
      order.sort((a, b) => d[a] - d[b]);
      let sum = 0;
      for (let q = 0; q < NEAR; q++) {
        const k = order[q] ?? 0;
        const wt = 1 / (d[k] + 0.04);
        n[(j * FW + i) * NEAR + q] = k;
        w[(j * FW + i) * NEAR + q] = wt;
        sum += wt;
      }
      for (let q = 0; q < NEAR; q++) w[(j * FW + i) * NEAR + q] /= sum;
    }
  }
  return { n, w };
}

// fields for one time step. wu/wv: wind km/h toward east/north; cu/cv: current knots; wave m; rain mm/h
export function buildFields(points, step, nb) {
  const N = FW * FH;
  const F = { wu: new Float32Array(N), wv: new Float32Array(N), cu: new Float32Array(N), cv: new Float32Array(N), wave: new Float32Array(N), rain: new Float32Array(N), pres: new Float32Array(N), temp: new Float32Array(N) };
  const vals = points.map((p) => {
    const [wind, windDir, wave, cur, curDir, rain, pres, temp] = p.v[step] || [];
    const wt = ((windDir ?? 0) + 180) * rad;
    const ct = (curDir ?? 0) * rad;
    return {
      wu: (wind ?? 0) * Math.sin(wt), wv: (wind ?? 0) * Math.cos(wt),
      cu: (cur ?? 0) * Math.sin(ct), cv: (cur ?? 0) * Math.cos(ct),
      ok: wind != null && wave != null, wave: wave ?? 0, rain: rain ?? 0, pres: pres ?? 1015, temp: temp ?? 15,
    };
  });
  for (let c = 0; c < N; c++) {
    // a point without data here is left out (counted as zero it would look like a calm sea)
    let sum = 0;
    for (let q = 0; q < NEAR; q++) if (vals[nb.n[c * NEAR + q]].ok) sum += nb.w[c * NEAR + q];
    let wu = 0, wv = 0, cu = 0, cv = 0, wave = 0, rain = 0, pres = 0, temp = 0;
    for (let q = 0; q < NEAR; q++) {
      const v = vals[nb.n[c * NEAR + q]];
      if (sum > 0 && !v.ok) continue;
      const w = nb.w[c * NEAR + q] / (sum || 1);
      wu += w * v.wu; wv += w * v.wv; cu += w * v.cu; cv += w * v.cv; wave += w * v.wave; rain += w * v.rain; pres += w * v.pres; temp += w * v.temp;
    }
    F.wu[c] = wu; F.wv[c] = wv; F.cu[c] = cu; F.cv[c] = cv; F.wave[c] = wave; F.rain[c] = rain; F.pres[c] = pres; F.temp[c] = temp;
  }
  return F;
}

// bilinear sample of one field at lon/lat (clamped)
export function sample(arr, lon, lat) {
  const fx = ((lon - FIELD.lon0) / (FIELD.lon1 - FIELD.lon0)) * FW - 0.5;
  const fy = ((Y0 - merc(Math.min(FIELD.lat1, Math.max(FIELD.lat0, lat)))) / (Y0 - Y1)) * FH - 0.5;
  const x = Math.min(FW - 1.001, Math.max(0, fx));
  const y = Math.min(FH - 1.001, Math.max(0, fy));
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j;
  const o = j * FW + i;
  return (arr[o] * (1 - a) + arr[o + 1] * a) * (1 - b) + (arr[o + FW] * (1 - a) + arr[o + FW + 1] * a) * b;
}
export const isSea = (mask, lon, lat) => {
  const i = Math.floor(((lon - FIELD.lon0) / (FIELD.lon1 - FIELD.lon0)) * FW);
  const y = (Y0 - merc(lat)) / (Y0 - Y1);
  const j = Math.floor(y * FH);
  return i >= 0 && i < FW && j >= 0 && j < FH && mask[j * FW + i] === 1;
};

// ---- colours (same ramps as the video) ----
export const R_WIND = [[0, [40, 70, 160, 1]], [8, [45, 140, 190, 1]], [15, [60, 175, 110, 1]], [22, [205, 195, 60, 1]], [30, [225, 125, 45, 1]], [40, [200, 55, 75, 1]]];
export const R_CUR = [[0, [12, 50, 90, 1]], [0.35, [20, 140, 160, 1]], [0.7, [60, 210, 190, 1]], [1.1, [170, 250, 220, 1]]];
export const R_WAVE = [[0.2, [40, 80, 170, 1]], [0.8, [45, 160, 215, 1]], [1.4, [80, 205, 160, 1]], [2.1, [235, 205, 80, 1]], [3, [235, 130, 60, 1]]];
export const R_RAIN = [[0, [80, 160, 255, 0]], [0.6, [80, 160, 255, 0.35]], [2, [100, 110, 255, 0.75]], [4, [150, 90, 255, 0.9]], [6, [220, 80, 255, 0.95]]];
export const R_PRES = [[995, [60, 60, 170, 1]], [1005, [50, 130, 200, 1]], [1013, [70, 185, 170, 1]], [1020, [200, 200, 90, 1]], [1028, [230, 150, 60, 1]], [1038, [210, 70, 80, 1]]];
export const R_TEMP = [[2, [70, 90, 200, 1]], [10, [50, 160, 210, 1]], [16, [70, 190, 140, 1]], [22, [215, 205, 70, 1]], [28, [235, 130, 50, 1]], [36, [205, 55, 60, 1]]];
export function ramp(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      const x = (v - a) / (b - a);
      return ca.map((c, k) => c + (cb[k] - c) * x);
    }
  }
  return stops[stops.length - 1][1];
}

// the colour image of one layer: FW x FH pixels, transparent over land
// pressure and temperature barely vary over a day, so their colours are spread over the range actually present
const SPREAD = [[0, [60, 60, 170, 1]], [0.25, [50, 130, 200, 1]], [0.5, [70, 185, 170, 1]], [0.75, [225, 190, 80, 1]], [1, [215, 80, 70, 1]]];
export function spreadRange(arr, mask, minSpan) {
  let lo = Infinity, hi = -Infinity;
  for (let c = 0; c < FW * FH; c++) if (mask[c]) { lo = Math.min(lo, arr[c]); hi = Math.max(hi, arr[c]); }
  const mid = (lo + hi) / 2, span = Math.max(hi - lo, minSpan);
  return { lo: mid - span / 2, hi: mid + span / 2 };
}
function spread(arr, mask, minSpan) {
  const { lo, hi } = spreadRange(arr, mask, minSpan);
  return (v) => ramp(SPREAD, (v - lo) / (hi - lo));
}
export function tintImage(layer, F, mask) {
  const img = new ImageData(FW, FH);
  const colP = layer === 'pressure' ? spread(F.pres, mask, 4) : null;
  const colT = layer === 'temp' ? spread(F.temp, mask, 5) : null;
  for (let c = 0; c < FW * FH; c++) {
    if (!mask[c]) continue;
    let col;
    if (layer === 'wind') col = ramp(R_WIND, Math.hypot(F.wu[c], F.wv[c]));
    else if (layer === 'current') col = ramp(R_CUR, Math.hypot(F.cu[c], F.cv[c]));
    else if (layer === 'wave') col = ramp(R_WAVE, F.wave[c]);
    else if (layer === 'pressure') col = colP(F.pres[c]);
    else if (layer === 'temp') col = colT(F.temp[c]);
    else col = ramp(R_RAIN, F.rain[c]);
    img.data[c * 4] = col[0]; img.data[c * 4 + 1] = col[1]; img.data[c * 4 + 2] = col[2]; img.data[c * 4 + 3] = col[3] * 255;
  }
  return img;
}
export const TINT_ALPHA = { wind: 0.62, current: 0.7, wave: 0.62, rain: 0.9, pressure: 0.55, temp: 0.62 };

// isobars: lines of equal pressure every `every` hPa (marching squares over the sea cells), as lon/lat segments
export function isobars(F, mask, every) {
  const out = new Map();
  const P = F.pres;
  let lo = Infinity, hi = -Infinity;
  for (let c = 0; c < FW * FH; c++) if (mask[c]) { lo = Math.min(lo, P[c]); hi = Math.max(hi, P[c]); }
  if (!every) every = hi - lo < 6 ? 1 : 2;
  for (let lv = Math.ceil(lo / every) * every; lv <= hi; lv += every) {
    const segs = [];
    for (let j = 0; j < FH - 1; j++) {
      for (let i = 0; i < FW - 1; i++) {
        const a = j * FW + i, b = a + 1, c2 = a + FW, d = c2 + 1;
        if (!(mask[a] && mask[b] && mask[c2] && mask[d])) continue;
        // corners: a top-left, b top-right, d bottom-right, c2 bottom-left
        const pts = [];
        const edge = (i0, j0, i1, j1, v0, v1) => {
          if ((v0 < lv) === (v1 < lv)) return;
          const t = (lv - v0) / (v1 - v0);
          pts.push([cellLon(i0 + (i1 - i0) * t), cellLat(j0 + (j1 - j0) * t)]);
        };
        edge(i, j, i + 1, j, P[a], P[b]);
        edge(i + 1, j, i + 1, j + 1, P[b], P[d]);
        edge(i, j + 1, i + 1, j + 1, P[c2], P[d]);
        edge(i, j, i, j + 1, P[a], P[c2]);
        if (pts.length >= 2) segs.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
        if (pts.length === 4) segs.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
      }
    }
    if (segs.length) out.set(lv, segs);
  }
  return out;
}

// colour key of a layer: value range, unit and the colour at each point of the range (0 = low, 1 = high)
export function legendOf(layer, F, mask) {
  const fixed = (stops, unit, lo = stops[0][0], hi = stops[stops.length - 1][0]) => ({ unit, lo, hi, colorAt: (t) => ramp(stops, lo + t * (hi - lo)) });
  if (layer === 'wind') return fixed(R_WIND, 'km/h', 0, 40);
  if (layer === 'current') return fixed(R_CUR, 'kn', 0, 1.1);
  if (layer === 'wave') return fixed(R_WAVE, 'm', 0.2, 3);
  if (layer === 'rain') return fixed(R_RAIN, 'mm/h', 0, 6);
  const r = layer === 'pressure' ? spreadRange(F.pres, mask, 4) : spreadRange(F.temp, mask, 5);
  return { unit: layer === 'pressure' ? 'hPa' : '°C', lo: r.lo, hi: r.hi, colorAt: (t) => ramp(SPREAD, t) };
}
