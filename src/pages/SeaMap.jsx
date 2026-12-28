import { lazy, Suspense, useMemo, useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { trackScreen } from '../lib/analytics';
import Icon from '../components/Icon.jsx';
import SeaMapView from '../components/SeaMapView.jsx';

// the professional map (MapLibre) loads only on this screen; the simple SVG map stays as the fallback
const SeaMapPro = lazy(() => import('../components/SeaMapPro.jsx'));
import { goBack } from '../lib/goBack';
import { getPosition } from '../lib/geo';
import { verdict, nowStamp, dirKey, portById, localToday, NEAR_DAYS } from '../lib/sea';
import { useCoast, useSeaGrid, usePointForecast, useSpots, inSeaBox, toward, windAgainstCurrent, beaufort, fmtPos } from '../lib/seaMap';
import { num, goClass, portName } from './Sea.jsx';

// Marine weather on a map ("خريطة البحر"): tap anywhere at sea for its forecast, layers for wind, rain,
// currents, waves, pressure and temperature, spots saved on the phone. Port forecasts stay on /sea.

const LAYERS = [
  { id: 'wind', icon: 'wind' },
  { id: 'rain', icon: 'cloud' },
  { id: 'current', icon: 'wave' },
  { id: 'wave', icon: 'drop' },
  { id: 'pressure', icon: 'compass' },
  { id: 'temp', icon: 'thermo' },
];

function Arrow({ deg, size = 18, cls = '' }) {
  if (deg == null) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${deg}deg)` }} className={`sm-arrow ${cls}`}>
      <path d="M12 21V3M6 9l6-6 6 6" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Compass({ deg, label }) {
  return (
    <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label={label} className="sm-compass">
      <circle cx="48" cy="48" r="40" className="sm-compass-ring" />
      <text x="48" y="17" textAnchor="middle" className="sm-compass-n">N</text>
      <text x="83" y="52" textAnchor="middle">E</text>
      <text x="48" y="87" textAnchor="middle">S</text>
      <text x="13" y="52" textAnchor="middle">W</text>
      {deg != null && (
        <g transform={`rotate(${deg} 48 48)`}>
          <path d="M48 76V24M38 34l10-12 10 12" className="sm-compass-arrow" />
        </g>
      )}
    </svg>
  );
}

export default function SeaMap() {
  useEffect(() => {
    trackScreen('sea_map');
  }, []);
  const { t, lang, locale } = useI18n();
  const nav = useNavigate();
  const coast = useCoast();
  const { user } = useAuth();
  const grid = useSeaGrid(user?.id);
  const { spots, add, remove } = useSpots();
  const [layer, setLayer] = useState('wind');
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState(null);
  const [center, setCenter] = useState(null);
  const [me, setMe] = useState(null);
  const [sheet, setSheet] = useState('peek');
  const [saving, setSaving] = useState(null); // point being saved as a spot
  const [spotName, setSpotName] = useState('');
  const [showSpots, setShowSpots] = useState(false);
  const [msg, setMsg] = useState(null);
  const [proFailed, setProFailed] = useState(false); // no WebGL or the map file is missing: use the simple map
  const fc = usePointForecast(picked);
  // open the slider on the current hour (the map's first step can be a few hours old)
  const [stepSet, setStepSet] = useState(false);
  useEffect(() => {
    if (stepSet || !grid?.steps?.length) return;
    const n = nowStamp().slice(0, 13);
    const i = grid.steps.findIndex((s) => s.slice(0, 13) >= n);
    setStep(i > 0 ? i - (grid.steps[i].slice(0, 13) > n ? 1 : 0) : 0);
    setStepSet(true);
  }, [grid, stepSet]);

  const pick = (p) => {
    if (!inSeaBox(p.lat, p.lon)) return setMsg(t('map.out_of_area'));
    setMsg(null);
    setPicked(p);
    setSheet('peek');
  };
  const locate = async () => {
    try {
      const p = await getPosition();
      const pos = { lat: p.lat, lon: p.lng };
      setMe(pos);
      setCenter({ ...pos, z: 160 });
    } catch (e) {
      setMsg(t(e?.message === 'denied' ? 'sea.gps_denied' : 'sea.gps_failed'));
    }
  };

  const now = nowStamp();
  const days = fc.data?.days || [];
  const hours = days.filter((d) => !d.locked).flatMap((d) => d.hours || []);
  const next = hours.filter((h) => h.t.slice(0, 13) >= now.slice(0, 13)).slice(0, 24);
  const cur = next[0];
  const near = fc.data?.nearPort ? portById(fc.data.nearPort) : null;
  const dir = (deg) => (dirKey(deg) ? t(`sea.dir_${dirKey(deg)}`) : '–');
  const stepTime = grid?.steps?.[step];
  // the hour the time slider points at: the point card follows the slider, like the map does.
  // Same clock as the map (Algiers local "YYYY-MM-DDTHH:MM"); nearest hour within 3 h, else nothing.
  const sel = useMemo(() => {
    if (!stepTime) return cur;
    const want = Date.parse(`${stepTime}:00Z`);
    let best = null;
    let gap = Infinity;
    for (const h of hours) {
      const d = Math.abs(Date.parse(`${h.t.slice(0, 16)}:00Z`) - want);
      if (d < gap) { gap = d; best = h; }
    }
    return gap <= 3 * 3600e3 ? best : null;
  }, [stepTime, hours, cur]);
  // the slider is on a day kept for Marsa Plus: say so instead of an empty card
  const stepLocked = !!stepTime && !sel && days.some((d) => d.locked && (!d.date || stepTime.startsWith(d.date)));
  // everything in the sheet reads from the slider hour: verdict, next 24 h, rain, day timeline
  const selIsNow = !!sel && sel.t.slice(0, 13) === now.slice(0, 13);
  const ahead = sel ? hours.filter((h) => h.t.slice(0, 13) >= sel.t.slice(0, 13)).slice(0, 24) : [];
  const v = sel ? verdict(hours, sel.t) : null;
  const today = sel ? days.find((d) => d.date === sel.t.slice(0, 10)) || days[0] : days[0];
  const clash = ahead.find(windAgainstCurrent);
  const rainNext = ahead.filter((_, i) => i % 3 === 0).slice(0, 8);
  const rainMax = ahead.reduce((m, h) => Math.max(m, h.rain ?? 0), 0);
  const rainAt = ahead.find((h) => (h.rain ?? 0) >= 0.5);
  // verdict time: add the weekday when it falls on another day than the slider hour
  const vHour = v?.at ? ahead.find((h) => h.t.slice(11, 16) === v.at) : null;
  const vAt = vHour && vHour.t.slice(0, 10) !== sel.t.slice(0, 10)
    ? new Date(`${vHour.t.slice(0, 16)}:00Z`).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    : v?.at;
  // Marsa Plus: one button per day, it jumps to midday (today: to now)
  const mapDays = useMemo(() => [...new Set((grid?.steps || []).map((s) => s.slice(0, 10)))], [grid]);
  const goDay = (d) => {
    const n = nowStamp();
    const want = Date.parse(`${d === n.slice(0, 10) ? n : `${d}T12:00`}:00Z`);
    let best = 0;
    grid.steps.forEach((s, i) => {
      if (s.slice(0, 10) !== d) return;
      const gap = (x) => Math.abs(Date.parse(`${x.slice(0, 16)}:00Z`) - want);
      if (grid.steps[best].slice(0, 10) !== d || gap(s) < gap(grid.steps[best])) best = i;
    });
    setStep(best);
  };
  const far = !!stepTime && Date.parse(stepTime.slice(0, 10)) - Date.parse(localToday()) >= NEAR_DAYS * 86400000;
  const noCurrent = layer === 'current' && !!grid?.points?.length && grid.points.every((p) => p.v[step]?.[3] == null);
  const stepLabel = stepTime ? new Date(`${stepTime}:00Z`).toLocaleString(locale, { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : '';

  const labels = useMemo(
    () => ({ map: t('map.title'), loading: t('common.loading'), zoomIn: t('map.zoom_in'), zoomOut: t('map.zoom_out'), layerName: Object.fromEntries(LAYERS.map((l) => [l.id, t(`map.layer_${l.id}`)])), kn: t('map.unit_kn') }),
    [t]
  );

  const saveSpot = () => {
    const name = spotName.trim() || t('map.spot_default');
    add({ name: name.slice(0, 40), lat: Number(saving.lat.toFixed(4)), lon: Number(saving.lon.toFixed(4)) });
    setSaving(null);
    setSpotName('');
  };

  return (
    <div className="seamap">
      {proFailed ? (
        <SeaMapView
          coast={coast}
          grid={grid}
          step={step}
          layer={layer}
          center={center}
          picked={picked}
          spots={spots}
          me={me}
          onTap={pick}
          onLongPress={(p) => inSeaBox(p.lat, p.lon) && setSaving(p)}
          labels={labels}
          lang={lang}
        />
      ) : (
        <Suspense fallback={<div className="seamap-loading">{labels.loading}</div>}>
          <SeaMapPro
            coast={coast}
            grid={grid}
            step={step}
            layer={layer}
            center={center}
            picked={picked}
            spots={spots}
            me={me}
            onTap={pick}
            onLongPress={(p) => inSeaBox(p.lat, p.lon) && setSaving(p)}
            labels={labels}
            lang={lang}
            onFail={() => setProFailed(true)}
          />
        </Suspense>
      )}

      <div className="seamap-top">
        <div className="seamap-bar">
          <button className="iconbtn" onClick={() => goBack(nav)} aria-label={t('common.back')}><Icon name="back" /></button>
          <b className="grow">{t('map.title')}</b>
          <button className="iconbtn" onClick={locate} aria-label={t('sea.my_location')}><Icon name="locate" /></button>
          <button className="iconbtn" onClick={() => setShowSpots(true)} aria-label={t('map.my_spots')}><Icon name="star" /></button>
        </div>
        <div className="seamap-chips">
          {LAYERS.map((l) => (
            <button key={l.id} className={`chip ${layer === l.id ? 'on' : ''}`} onClick={() => setLayer(l.id)}>
              <Icon name={l.icon} size={14} /> {t(`map.layer_${l.id}`)}
            </button>
          ))}
        </div>
        {noCurrent && <p className="seamap-hint">{t('map.no_current')}</p>}
        {msg && <p className="msg err seamap-msg">{msg}</p>}
        {!picked && <p className="seamap-hint">{t('map.hint')}</p>}
      </div>

      <section className={`seamap-sheet ${picked ? sheet : 'closed'}`} aria-live="polite">
        <button className="seamap-handle" onClick={() => setSheet(sheet === 'full' ? 'peek' : 'full')} aria-label={t(sheet === 'full' ? 'map.less' : 'map.more')}><i /></button>

        {grid?.steps?.length > 1 && (
          <div className="seamap-time" dir="ltr">
            <b>{stepLabel}</b>
            <input type="range" min="0" max={grid.steps.length - 1} value={step} onChange={(e) => setStep(Number(e.target.value))} aria-label={t('map.time')} />
            <span className="muted small">{grid.plus ? <bdi dir={lang === 'ar' ? 'rtl' : 'ltr'}>{mapDays.length} {t('map.days_short')}</bdi> : '48 h'}</span>
          </div>
        )}
        {grid?.plus && mapDays.length > 3 && (
          <div className="seamap-days" role="group" aria-label={t('map.time')}>
            {mapDays.map((d) => (
              <button key={d} type="button" className={stepTime?.startsWith(d) ? 'on' : ''} aria-pressed={!!stepTime?.startsWith(d)} onClick={() => goDay(d)}>
                {new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })}
                <b dir="ltr">{Number(d.slice(8))}/{Number(d.slice(5, 7))}</b>
              </button>
            ))}
          </div>
        )}
        {grid?.steps?.length > 1 && grid.plus === false && (
          <Link className="seamap-more" to="/plus"><Icon name="lock" size={14} /> {t('map.plus_more')}</Link>
        )}

        {picked && (
          <>
            <div className="seamap-head">
              <div className="grow">
                <b>{near ? t('map.off_port', { km: fc.data?.nearKm ?? '–', port: portName(near, lang) }) : t('map.point')}</b>
                <span className="muted small" dir="ltr">{fmtPos(picked.lat, picked.lon)}</span>
              </div>
              {sel && <span className={`sea-pill ${sel.level}`}>{t(`sea.${sel.level}`)}</span>}
            </div>

            {fc.loading && <p className="muted">{t('common.loading')}</p>}
            {fc.error && <p className="msg err">{t(fc.error === 'land' ? 'map.on_land' : fc.error === 'out_of_area' ? 'map.out_of_area' : 'sea.unavailable')}</p>}
            {fc.data?.stale && <p className="msg info">{t('sea.stale')}</p>}

            {stepLocked && (
              <Link className="msg info seamap-locked" to="/plus"><Icon name="lock" size={14} /> {t('map.hour_locked')}</Link>
            )}

            {far && sel && <p className="muted small seamap-far">{t('sea.far_note')}</p>}

            {sel && (
              <div className="sea-tiles seamap-mini">
                <div className="sea-tile"><span className="sea-tile-h">{t('sea.wave')}</span><b dir="ltr">{num(sel.wave, 1)} {t('unit.m')}</b><span className="muted small">{dir(sel.waveDir)}</span></div>
                <div className="sea-tile"><span className="sea-tile-h">{t('sea.wind')}</span><b dir="ltr">{num(sel.wind)} <Arrow deg={toward(sel.windDir)} size={14} /></b><span className="muted small">{t('sea.kmh')} · {dir(sel.windDir)}</span></div>
                <div className="sea-tile"><span className="sea-tile-h">{t('sea.water')}</span><b dir="ltr">{sel.water == null ? '–' : `${num(sel.water)}°`}</b><span className="muted small">{t('sea.air')} {num(sel.temp)}°</span></div>
              </div>
            )}

            <div className="seamap-actions">
              <button className="btn" onClick={() => setSheet(sheet === 'full' ? 'peek' : 'full')}>{t(sheet === 'full' ? 'map.less' : 'map.more')}</button>
              <button className="btn alt" onClick={() => setSaving(picked)}><Icon name="star" size={16} /> {t('map.save')}</button>
            </div>

            {sheet === 'full' && sel && (
              <div className="seamap-full">
                {v && (
                  <section className="sea-verdict">
                    <span className={`sea-pill ${sel.level}`}>{selIsNow ? t('sea.now_is', { level: t(`sea.${sel.level}`) }) : t('map.sea_at', { level: t(`sea.${sel.level}`), at: stepLabel })}</span>
                    <div className="sea-verdict-main">{t(`sea.${v.kind}`, { at: vAt })}</div>
                    <p>{t('sea.max_next', { wave: num(v.waveMax, 1), wind: num(v.windMax) })}</p>
                  </section>
                )}

                {sel && (
                <div className="sm-grid">
                  <div className="sm-card">
                    <span className="sm-h">{t('sea.wind')}</span>
                    <Compass deg={toward(sel.windDir)} label={t('sea.from', { dir: dir(sel.windDir) })} />
                    <b className="sm-big" dir="ltr">{num(sel.wind)} <small>{t('sea.kmh')}</small></b>
                    <span className="muted small">{t('sea.from', { dir: dir(sel.windDir) })} · {t('sea.gusts', { n: num(sel.gust) })}</span>
                    <span className="sm-tag">{t('map.beaufort', { n: beaufort(sel.wind) })}</span>
                  </div>
                  <div className="sm-card">
                    <span className="sm-h">{t('sea.wave')}</span>
                    <div className="sm-wave">
                      <span className="sm-gauge"><i className={goClass(sel.level)} style={{ height: `${Math.min(100, Math.round(((sel.wave ?? 0) / 3) * 100))}%` }} /></span>
                      <span className="sm-scale" dir="ltr"><span>3 m</span><span>1.5</span><span>0</span></span>
                      <Arrow deg={toward(sel.waveDir)} size={30} />
                    </div>
                    <b className="sm-big" dir="ltr">{num(sel.wave, 1)} <small>{t('unit.m')}</small></b>
                    <span className="muted small">{dir(sel.waveDir)}{sel.period != null ? ` · ${t('sea.period_s', { n: sel.period })}` : ''}</span>
                  </div>
                  <div className="sm-card">
                    <span className="sm-h">{t('sea.col_swell')}</span>
                    <svg width="110" height="50" viewBox="0 0 120 60" aria-hidden="true" className="sm-swell">
                      <path d="M4 22c10-12 20-12 30 0s20 12 30 0 20-12 30 0 16 8 22 4" />
                      <path d="M4 42c10-12 20-12 30 0s20 12 30 0 20-12 30 0 16 8 22 4" className="light" />
                    </svg>
                    <b className="sm-big" dir="ltr">{num(sel.swell, 1)} <small>{t('unit.m')}</small></b>
                    <span className="muted small">{dir(sel.swellDir)}{sel.swellPeriod != null ? ` · ${t('sea.period_s', { n: sel.swellPeriod })}` : ''}</span>
                  </div>
                  <div className="sm-card">
                    <span className="sm-h">{t('sea.water')}</span>
                    <b className="sm-big" dir="ltr">{sel.water == null ? '–' : `${num(sel.water)}°`}</b>
                    <span className="muted small">{t('sea.air')} {num(sel.temp)}° {today && !today.locked ? `· ${t('sea.minmax', { min: num(today.tMin), max: num(today.tMax) })}` : ''}</span>
                    {sel.pressure != null && <span className="muted small">{t('sea.pressure', { n: sel.pressure })}</span>}
                  </div>
                </div>
                )}

                {sel && sel.cur != null && (
                  <div className="sm-card wide">
                    <div className="sm-row">
                      <Compass deg={sel.curDir} label={t('map.current')} />
                      <div className="grow">
                        <span className="sm-h">{t('map.current')}</span>
                        <b className="sm-big" dir="ltr">{num(sel.cur, 1)} <small>{t('map.knots')}</small></b>
                        <span className="muted small">{t('map.current_to', { dir: dir(sel.curDir), kmh: num((sel.cur ?? 0) * 1.852, 1) })}</span>
                      </div>
                    </div>
                    {clash && <p className="sm-warn">{t('map.wind_vs_current', { at: clash.t.slice(11, 16) })}</p>}
                  </div>
                )}

                <div className="sm-card wide">
                  <span className="sm-h">{t('map.rain')}</span>
                  <b>{rainAt ? t('map.rain_at', { at: rainAt.t.slice(11, 16), mm: num(rainMax, 1) }) : t('map.no_rain')}</b>
                  <div className="sm-rain" dir="ltr">
                    {rainNext.map((h) => (
                      <span key={h.t}>
                        <i style={{ height: `${Math.max(3, Math.min(100, Math.round(((h.rain ?? 0) / 3) * 100)))}%` }} className={(h.rain ?? 0) >= 1 ? 'hi' : ''} />
                        <small>{h.t.slice(11, 13)}</small>
                      </span>
                    ))}
                  </div>
                  {sel && sel.vis != null && <span className="muted small">{t('map.visibility', { km: num(sel.vis) })}</span>}
                </div>

                {today?.hours?.length > 0 && (
                  <section className="box">
                    <div className="sea-row-head"><b>{t('sea.best_time')}</b><span className="muted small" dir="ltr">00 → 24</span></div>
                    <div className="sea-timeline" dir="ltr">
                      {today.hours.map((h) => <span key={h.t} className={goClass(h.level)} />)}
                    </div>
                    <div className="sea-ticks" dir="ltr"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
                  </section>
                )}

                <div className="sea-hours">
                  {ahead.filter((_, i) => i % 2 === 0).map((h) => (
                    <div key={h.t} className="sea-hour">
                      <span className="muted small">{h.t.slice(11, 13)}</span>
                      <Arrow deg={toward(h.windDir)} cls={h.level} />
                      <b dir="ltr">{num(h.wind)}</b>
                      <span className="muted small" dir="ltr">{num(h.wave, 1)} {t('unit.m')}</span>
                    </div>
                  ))}
                </div>

                <p className="muted small center">
                  {t('sea.source')}<br />{t('sea.safety')}<br />
                  <Link className="linkbtn" to="/sea">{t('map.port_forecast')}</Link>
                </p>
              </div>
            )}
          </>
        )}
      </section>

      {saving && (
        <div className="seamap-modal" role="dialog" aria-modal="true" aria-label={t('map.new_spot')}>
          <div className="seamap-modal-box">
            <b>{t('map.new_spot')}</b>
            <span className="muted small" dir="ltr">{fmtPos(saving.lat, saving.lon)}</span>
            <label className="field">
              <span>{t('map.spot_name')}</span>
              <input className="input" value={spotName} maxLength={40} onChange={(e) => setSpotName(e.target.value)} placeholder={t('map.spot_default')} autoFocus />
            </label>
            <p className="muted small">{t('map.spot_private')}</p>
            <div className="seamap-actions">
              <button className="btn" onClick={saveSpot}>{t('map.save')}</button>
              <button className="btn alt" onClick={() => setSaving(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        </div>
      )}

      {showSpots && (
        <div className="seamap-modal" role="dialog" aria-modal="true" aria-label={t('map.my_spots')}>
          <div className="seamap-modal-box">
            <div className="seamap-bar"><b className="grow">{t('map.my_spots')}</b><button className="iconbtn" onClick={() => setShowSpots(false)} aria-label={t('common.close')}><Icon name="x" /></button></div>
            {!spots.length && <p className="muted">{t('map.no_spots')}</p>}
            {spots.map((sp) => (
              <div key={sp.id} className="seamap-spot-row">
                <button className="linkbtn grow" onClick={() => { setShowSpots(false); setCenter({ lat: sp.lat, lon: sp.lon, z: 160 }); pick({ lat: sp.lat, lon: sp.lon }); }}>
                  <b>{sp.name}</b><br /><span className="muted small" dir="ltr">{fmtPos(sp.lat, sp.lon)}</span>
                </button>
                <button className="iconbtn" onClick={() => remove(sp.id)} aria-label={t('map.delete_spot')}><Icon name="trash" size={18} /></button>
              </div>
            ))}
            <p className="muted small">{t('map.spot_private')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
