import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import Icon from '../components/Icon.jsx';
import { goBack } from '../lib/goBack';
import { usePlus } from '../lib/sea';

// "مرسى بلس": what the subscription will open. Coming soon: there is no way to subscribe or pay in the app yet
// (payment will be added once Marsa runs on its server in Algeria). An account the admin turned on by hand
// (public.plus_subscriptions, migration 028) already gets all 7 days and sees its end date here.
const FEATURES = ['f1', 'f2', 'f3', 'f4'];

export default function Plus() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const plus = usePlus(user?.id);

  return (
    <div className="seapage">
      <div className="topbar">
        <button className="iconbtn" onClick={() => goBack(nav)} aria-label={t('common.back')}><Icon name="back" /></button>
      </div>

      <section className="sea-verdict">
        <span className="sea-pill plus">{t('plus.name')} · {t('plus.soon')}</span>
        <h1 className="sea-verdict-main">{t('plus.hero')}</h1>
        <p>{t('plus.hero_sub')}</p>
      </section>

      {plus.active ? (
        <p className="msg ok">{t('plus.active_until', { date: plus.until.toLocaleDateString(locale) })}</p>
      ) : (
        <p className="msg info">{t('plus.soon_note')}</p>
      )}

      <section className="box plus-feats">
        {FEATURES.map((f) => (
          <div key={f} className="plus-feat">
            <span className="plus-check"><Icon name="check" size={16} stroke={2.6} /></span>
            <span><b>{t(`plus.${f}`)}</b><br /><span className="muted small">{t(`plus.${f}d`)}</span></span>
          </div>
        ))}
        <p className="muted small">{t('plus.free_note')}</p>
      </section>

      <p className="muted small center">{t('sea.safety')}</p>
    </div>
  );
}
