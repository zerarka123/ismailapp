import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { trackScreen } from '../lib/analytics';
import Icon from '../components/Icon.jsx';
import { goBack } from '../lib/goBack';
import { useSeaForecast, useSeaPort, dirKey, nowStamp, NEAR_DAYS } from '../lib/sea';
import { isGo } from '../../supabase/functions/_shared/sea.js';
import { portName, num, dayLabel } from './Sea.jsx';

const hhmm = (stamp) => stamp.slice(11, 16);
const plusHour = (stamp) => `${String((Number(stamp.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00`;

// Advice for one day: calmest 4 hours when the whole day is fine, else the longest fine stretch, else stay in.
function dayAdvice(hours) {
  if (!hours.length) return null;
  if (hours.every((h) => isGo(h.level))) {
    let best = 0;
    let bestSum = Infinity;
    for (let i = 0; i + 4 <= hours.length; i++) {
      const sum = hours.slice(i, i + 4).reduce((s, h) => s + (h.wave ?? 0) + (h.wind ?? 0) / 20, 0);
      if (sum < bestSum) [best, bestSum] = [i, sum];
    }
    const last = hours[Math.min(best + 3, hours.length - 1)];
    return { key: 'sea.day_advice_go', from: hhmm(hours[best].t), to: plusHour(last.t) };
  }
  let run = null;
  let cur = null;
  hours.forEach((h, i) => {
    if (isGo(h.level)) {
      cur = cur ? { ...cur, end: i } : { start: i, end: i };
      if (!run || cur.end - cur.start > run.end - run.start) run = cur;
    } else cur = null;
  });
  if (run && run.end - run.start >= 1) return { key: 'sea.day_advice_calm', from: hhmm(hours[run.start].t), to: plusHour(hours[run.end].t) };
  return { key: 'sea.day_advice_no' };
}

export default function SeaDay() {
  useEffect(() => {
    trackScreen('sea_day');
  }, []);
  const { date } = useParams();
  const { user, profile } = useAuth();
  const { t, lang, locale } = useI18n();
  const nav = useNavigate();
  const sp = useSeaPort(profile?.wilaya_id ?? null);
  const { data, error, reload } = useSeaForecast(sp.port.id, user?.id);
  const days = data?.days || [];
  const i = days.findIndex((d) => d.date === date);
  const day = days[i];
  const hours = day?.hours || []; // the table: every hour
  const bars = hours.filter((h) => Number(h.t.slice(11, 13)) % 3 === 0); // the chart: every 3 hours
  const peak = Math.max(2.5, ...bars.map((h) => h.wave ?? 0));
  // today: only the hours still to come, a calm window that is over helps nobody
  const advice = day && !day.locked ? dayAdvice(hours.filter((h) => h.t.slice(0, 13) >= nowStamp().slice(0, 13))) : null;
  const dir = (deg) => (dirKey(deg) ? t(`sea.dir_${dirKey(deg)}`) : '');

  return (
    <div className="seapage">
      <div className="topbar">
        <button className="iconbtn" onClick={() => goBack(nav)} aria-label={t('common.back')}><Icon name="back" /></button>
        <div className="grow">
          <h2>{day ? `${dayLabel(day.date, i, t, locale)} ${new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long' })}` : t('sea.screen_title')}</h2>
          <span className="muted small">{t('sea.near', { port: portName(sp.port, lang) })}</span>
        </div>
      </div>

      {error && <p className="msg err">{t('sea.unavailable')} <button className="linkbtn" onClick={reload}>{t('common.retry')}</button></p>}
      {!data && !error && <p className="muted center">{t('common.loading')}</p>}
      {data && !day && <p className="empty">{t('sea.unavailable')}</p>}

      {day?.locked && (
        <div className="needlogin">
          <span className={`sea-pill ${day.level}`}>{t(`sea.${day.level}`)}</span>
          <p>{t('sea.day_locked')}</p>
          <Link className="btn alt" to="/plus">{t('plus.name')}</Link>
        </div>
      )}

      {day && !day.locked && (
        <>
          <section className={`box sea-advice ${day.level}`}>
            <span className={`sea-pill ${day.level}`}>{t(`sea.${day.level}`)}</span>
            {advice && <p>{t(advice.key, { from: advice.from, to: advice.to })}</p>}
            {i >= NEAR_DAYS && <span className="muted small">{t('sea.far_note')}</span>}
          </section>

          <section className="box">
            <div className="sea-row-head"><b>{t('sea.wave_chart')}</b><span className="muted small">{t('sea.every3h')}</span></div>
            <div className="sea-chart" dir="ltr">
              {bars.map((h) => (
                <div key={h.t} className="sea-chart-col">
                  <span>{num(h.wave, 1)}</span>
                  <i className={h.level} style={{ height: `${Math.round(((h.wave ?? 0) / peak) * 110)}px` }} />
                  <small>{h.t.slice(11, 13)}</small>
                </div>
              ))}
            </div>
          </section>

          <section className="box sea-table">
            <div className="sea-trow head">
              <span>{t('sea.col_hour')}</span><span>{t('sea.wave')}</span><span>{t('sea.col_swell')}</span>
              <span>{t('sea.col_period')}</span><span>{t('sea.wind')}</span><span>{t('sea.col_gust')}</span>
            </div>
            {hours.map((h) => (
              <div key={h.t} className="sea-trow">
                <b>{hhmm(h.t)}</b>
                <b className={`lv-${h.level}`}>{num(h.wave, 1)}</b>
                <span>{num(h.swell, 1)}</span>
                <span>{h.period != null ? t('sea.period_s', { n: h.period }) : '–'}</span>
                <span>{num(h.wind)} <small>{dir(h.windDir)}</small></span>
                <span>{num(h.gust)}</span>
              </div>
            ))}
            <p className="muted small">{t('sea.table_note')}</p>
          </section>

          <div className="sea-tiles">
            <section className="sea-tile">
              <span className="sea-tile-h"><Icon name="drop" size={16} />{t('sea.water')}</span>
              <b><bdi dir="ltr">{day.water == null ? '–' : `${num(day.water)}°`}</bdi></b>
              <span className="muted small">{t('sea.air')} <bdi dir="ltr">{num(day.tMin)}° / {num(day.tMax)}°</bdi></span>
            </section>
            <section className="sea-tile">
              <span className="sea-tile-h"><Icon name="sun" size={16} />{t('sea.sun')}</span>
              <span className="small">{t('sea.sunrise', { t: day.sunrise ?? '–' })}</span>
              <span className="small">{t('sea.sunset', { t: day.sunset ?? '–' })}</span>
            </section>
          </div>

          <p className="muted small center sea-foot">{t('sea.source')}<br />{t('sea.safety')}</p>
        </>
      )}
    </div>
  );
}
