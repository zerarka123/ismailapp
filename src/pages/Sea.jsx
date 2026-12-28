import { Fragment, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { trackScreen } from '../lib/analytics';
import Icon from '../components/Icon.jsx';
import NotifyPrompt from '../components/NotifyPrompt.jsx';
import { goBack } from '../lib/goBack';
import { WEATHER_URL } from '../config';
import { usePlusOffer } from '../lib/plus';
import { PORTS, NEAR_DAYS, useSeaForecast, useSeaPort, verdict, nowStamp, dirKey } from '../lib/sea';

// "الطقس البحري": the screen behind the cloud button. Data from the sea-forecast edge function (Open-Meteo).
export const portName = (p, lang) => (lang === 'ar' ? p.ar : p.fr);
export const num = (v, digits = 0) => (v == null ? '–' : Number(v).toFixed(digits));
// sea level -> colour class used by bars, pills and the day list
export const goClass = (level) => (level === 'danger' ? 'no' : level === 'rough' ? 'careful' : 'ok');

export function DirText({ deg }) {
  const { t } = useI18n();
  const k = dirKey(deg);
  return k ? t('sea.from', { dir: t(`sea.dir_${k}`) }) : null;
}

export function dayLabel(date, i, t, locale) {
  if (i === 0) return t('sea.today');
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'long' });
}

export default function Sea() {
  useEffect(() => {
    trackScreen('sea');
  }, []);
  const { user, profile } = useAuth();
  const { t, lang, locale } = useI18n();
  const nav = useNavigate();
  const sp = useSeaPort(profile?.wilaya_id ?? null);
  const { data, loading, error, reload } = useSeaForecast(sp.port.id, user?.id);

  const offer = usePlusOffer(user?.id);

  const now = nowStamp();
  const days = data?.days || [];
  const openHours = days.filter((d) => !d.locked).flatMap((d) => d.hours);
  const next = openHours.filter((h) => h.t.slice(0, 13) >= now.slice(0, 13)).slice(0, 24);
  const cur = next[0];
  const v = verdict(openHours, now);
  const today = days[0];
  const updated = data?.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Algiers' }) : null;

  return (
    <div className="seapage">
      <div className="topbar">
        <button className="iconbtn" onClick={() => goBack(nav)} aria-label={t('common.back')}><Icon name="back" /></button>
        <h2>{t('sea.screen_title')}</h2>
        <button className="iconbtn" onClick={reload} aria-label={t('common.retry')} disabled={loading}><Icon name="renew" /></button>
      </div>

      <NotifyPrompt />

      <div className="sea-where">
        <Icon name="pin" size={20} />
        <div className="sea-where-text">
          <b>{t('sea.near', { port: portName(sp.port, lang) })}</b>
          <span className="muted small">
            {sp.gps && sp.km != null ? t('sea.near_km', { km: sp.km }) : ''}
            {sp.gps && sp.km != null && updated ? ' · ' : ''}
            {updated ? t('sea.updated', { time: updated }) : ''}
          </span>
        </div>
        <button className="mini" onClick={sp.locate} disabled={sp.locating}>
          {sp.locating ? t('sea.locating') : t('sea.my_location')}
        </button>
      </div>
      {/* The map data now comes from Open-Meteo on the server; set VITE_SEA_MAP=1 at build time to show the button. */}
      {import.meta.env.VITE_SEA_MAP === '1' && (
        <Link className="btn sm sea-map-btn" to="/sea/map"><Icon name="pin" size={16} /> {t('map.open')}</Link>
      )}
      <select className="input sea-select" value={sp.port.id} onChange={(e) => sp.choose(e.target.value)} aria-label={t('sea.port')}>
        {PORTS.map((p) => <option key={p.id} value={p.id}>{portName(p, lang)}</option>)}
      </select>
      {sp.gpsError && <p className="msg err">{t(sp.gpsError === 'denied' ? 'sea.gps_denied' : 'sea.gps_failed')}</p>}
      {data?.stale && <p className="msg info">{t('sea.stale')}</p>}

      {error && <p className="msg err">{t('sea.unavailable')} <button className="linkbtn" onClick={reload}>{t('common.retry')}</button></p>}
      {!data && !error && <p className="muted center">{t('common.loading')}</p>}

      {v && cur && (
        <>
          <section className="sea-verdict">
            <span className={`sea-pill ${cur.level}`}>{t('sea.now_is', { level: t(`sea.${cur.level}`) })}</span>
            <div className="sea-verdict-main">{t(`sea.${v.kind}`, { at: v.at })}</div>
            <p>{t('sea.max_next', { wave: num(v.waveMax, 1), wind: num(v.windMax) })}</p>
          </section>

          <div className="sea-tiles">
            <div className="sea-tile">
              <span className="sea-tile-h"><Icon name="wave" size={16} />{t('sea.wave')}</span>
              <b><bdi dir="ltr">{num(cur.wave, 1)}</bdi> <small>{t('unit.m')}</small></b>
              <span className="muted small"><DirText deg={cur.waveDir} />{cur.period != null ? ` · ${t('sea.period_s', { n: cur.period })}` : ''}</span>
            </div>
            <div className="sea-tile">
              <span className="sea-tile-h"><Icon name="wind" size={16} />{t('sea.wind')}</span>
              <b><bdi dir="ltr">{num(cur.wind)}</bdi> <small>{t('sea.kmh')}</small></b>
              <span className="muted small"><DirText deg={cur.windDir} /> · {t('sea.gusts', { n: num(cur.gust) })}</span>
            </div>
            <div className="sea-tile">
              <span className="sea-tile-h"><Icon name="thermo" size={16} />{t('sea.air')}</span>
              <b><bdi dir="ltr">{num(cur.temp)}°</bdi></b>
              <span className="muted small">{today && !today.locked ? t('sea.minmax', { min: num(today.tMin), max: num(today.tMax) }) : ''}</span>
            </div>
            <div className="sea-tile">
              <span className="sea-tile-h"><Icon name="drop" size={16} />{t('sea.water')}</span>
              <b><bdi dir="ltr">{num(cur.water)}°</bdi></b>
              <span className="muted small">{cur.pressure != null ? t('sea.pressure', { n: cur.pressure }) : ''}</span>
            </div>
          </div>

          {today?.hours?.length > 0 && (
            <section className="box">
              <div className="sea-row-head"><b>{t('sea.best_time')}</b><span className="muted small" dir="ltr">00 → 24</span></div>
              <div className="sea-timeline" dir="ltr">
                {today.hours.map((h) => <span key={h.t} className={goClass(h.level)} title={h.t.slice(11, 16)} />)}
              </div>
              <div className="sea-ticks" dir="ltr"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
              <div className="sea-legend">
                <span><i className="ok" />{t('sea.ok')}</span>
                <span><i className="careful" />{t('sea.careful')}</span>
                <span><i className="no" />{t('sea.no')}</span>
              </div>
            </section>
          )}

          <div className="sea-row-head sea-gap">
            <b>{t('sea.hourly')}</b>
            <Link className="linkbtn small" to={`/sea/${today.date}`}>{t('sea.details')}</Link>
          </div>
          <div className="sea-hours">
            {next.map((h) => (
              <div key={h.t} className="sea-hour">
                <span className="muted small">{h.t.slice(11, 13)}</span>
                <span className="sea-bar"><i className={h.level} style={{ height: `${Math.min(100, Math.round(((h.wave ?? 0) / 2.5) * 100))}%` }} /></span>
                <b dir="ltr">{num(h.wave, 1)} {t('unit.m')}</b>
                <span className="muted small" dir="ltr">{num(h.wind)} {t('sea.kmh')}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {data && !data.plus && (
        <Link className="sea-plus-card" to="/plus">
          <Icon name="star" size={26} />
          <span className="grow"><b>{t('plus.name')}</b><br /><span className="small">{t('plus.banner')}</span></span>
          {offer && <b>{t('plus.subscribe')}</b>}
        </Link>
      )}

      {days.length > 0 && (
        <section className="box sea-week">
          <b className="sea-week-title">{t('sea.week', { n: days.length })}</b>
          {days.map((d, i) => (
            <Fragment key={d.date}>
            {i === NEAR_DAYS && <p className="muted small sea-far">{t('sea.far_from_here')}</p>}
            <Link className="sea-day-row" to={d.locked ? '/plus' : `/sea/${d.date}`}>
              <span className="sea-day-name">
                {dayLabel(d.date, i, t, locale)}
                {i > 0 && <small dir="ltr">{Number(d.date.slice(8))}/{Number(d.date.slice(5, 7))}</small>}
              </span>
              <span className={`sea-pill ${d.level}`}>{t(`sea.${d.level}`)}</span>
              <span className="grow" />
              {d.locked ? (
                <span className="sea-lock"><Icon name="lock" size={14} />{t('sea.plus')}</span>
              ) : (
                <>
                  <b dir="ltr">{num(d.waveMax, 1)} {t('unit.m')}</b>
                  <span className="muted small sea-temp" dir="ltr">{num(d.tMin)}°/{num(d.tMax)}°</span>
                </>
              )}
            </Link>
            </Fragment>
          ))}
        </section>
      )}

      <p className="muted small center sea-foot">
        {t('sea.source')}<br />
        <a className="linkbtn" href={WEATHER_URL} target="_blank" rel="noopener noreferrer">{t('sea.official')}</a>
        <br />{t('sea.safety')}
      </p>
    </div>
  );
}
