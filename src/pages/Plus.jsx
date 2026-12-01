import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import Icon from '../components/Icon.jsx';
import { goBack } from '../lib/goBack';
import { usePlus } from '../lib/sea';
import { PLUS_PRICES, SUPPORT_WHATSAPP } from '../config';

// "مرسى بلس": what the subscription opens, the two periods, and how to subscribe.
// Payment is not wired yet (Google Play Billing or a local card, to be decided): for now the user messages the
// team and the admin turns Plus on (public.plus_subscriptions, migration 028).
const FEATURES = ['f1', 'f2', 'f3', 'f4'];

export default function Plus() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const plus = usePlus(user?.id);
  const [plan, setPlan] = useState('year');

  const price = (p) => (PLUS_PRICES[p] ? `${PLUS_PRICES[p].toLocaleString(locale)} ${t('price.currency')}` : t('plus.price_soon'));
  const msg = encodeURIComponent(`${t('plus.name')} · ${t(`plus.${plan}`)} · ${user?.email || user?.phone || user?.id || ''}`);
  const contact = SUPPORT_WHATSAPP ? `https://wa.me/${SUPPORT_WHATSAPP}?text=${msg}` : null;

  return (
    <div className="seapage">
      <div className="topbar">
        <button className="iconbtn" onClick={() => goBack(nav)} aria-label={t('common.back')}><Icon name="back" /></button>
      </div>

      <section className="sea-verdict">
        <span className="sea-pill plus">{t('plus.name')}</span>
        <h1 className="sea-verdict-main">{t('plus.hero')}</h1>
        <p>{t('plus.hero_sub')}</p>
      </section>

      {plus.active && <p className="msg ok">{t('plus.active_until', { date: plus.until.toLocaleDateString(locale) })}</p>}

      <section className="box plus-feats">
        {FEATURES.map((f) => (
          <div key={f} className="plus-feat">
            <span className="plus-check"><Icon name="check" size={16} stroke={2.6} /></span>
            <span><b>{t(`plus.${f}`)}</b><br /><span className="muted small">{t(`plus.${f}d`)}</span></span>
          </div>
        ))}
        <p className="muted small">{t('plus.free_note')}</p>
      </section>

      {!plus.active && (
        <>
          <div className="plus-plans" role="radiogroup" aria-label={t('plus.name')}>
            {['month', 'year'].map((p) => (
              <button key={p} type="button" role="radio" aria-checked={plan === p} className={`plus-plan ${plan === p ? 'on' : ''}`} onClick={() => setPlan(p)}>
                {p === 'year' && <span className="plus-best">{t('plus.best')}</span>}
                <span>{t(`plus.${p}`)}</span>
                <b>{price(p)}</b>
                <span className="muted small">{t(p === 'year' ? 'plus.per_year' : 'plus.per_month')}</span>
              </button>
            ))}
          </div>

          <p className="msg info">{t('plus.how')}</p>
          {!user ? (
            <Link className="btn sand" to="/login?next=%2Fplus">{t('plus.login_first')}</Link>
          ) : contact ? (
            <a className="btn sand" href={contact} target="_blank" rel="noopener noreferrer">{t('plus.contact')}</a>
          ) : (
            <Link className="btn sand" to="/support">{t('plus.contact')}</Link>
          )}
          <p className="muted small center">{t('plus.renew')}</p>
        </>
      )}
      <p className="muted small center">{t('sea.safety')}</p>
    </div>
  );
}
