import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { boatTypeName } from '../i18n/names.js';
import { useNotifications } from '../notifications.jsx';
import { MARKET_KINDS } from '../config';
import { useListings } from '../lib/useListings';
import Icon from '../components/Icon.jsx';
import ListingCard from '../components/ListingCard.jsx';
import ListingFeed from '../components/ListingFeed.jsx';
import LanguageSwitcher from '../components/LanguageSwitcher.jsx';
import NotifyPrompt from '../components/NotifyPrompt.jsx';
import { listAnnouncements, readIds } from '../lib/announcements';
import { getBoatTypes } from '../lib/refData';
import SponsorsStrip from '../components/SponsorsStrip.jsx';

// Latest admin announcement (last 30 days) as a small banner that opens "What's new"
function NewsStrip() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [a, setA] = useState(null);
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    let alive = true;
    listAnnouncements(1).then(async ({ data }) => {
      const last = data?.[0];
      if (!alive || !last || Date.now() - new Date(last.created_at).getTime() > 30 * 86400000) return;
      setA(last);
      if (user) setUnseen(!(await readIds(user.id, [last.id])).has(last.id));
    }, () => {});
    return () => {
      alive = false;
    };
  }, [user?.id]);
  if (!a) return null;
  return (
    <Link to={`/news?a=${a.id}`} className="news-strip">
      <Icon name="megaphone" />
      <span dir="auto">{a.title}</span>
      {unseen && <span className="pill warn">{t('ann.new')}</span>}
      <b>{t('ann.news_title')}</b>
    </Link>
  );
}

// Paid placements on top of the market (listings.sponsored_until set by an admin)
function SponsoredStrip() {
  const { t } = useI18n();
  const { items } = useListings({ kinds: MARKET_KINDS, sponsored: true });
  if (!items.length) return null;
  return (
    <section className="sponsored">
      <div className="section-title">⭐ {t('home.sponsored')}</div>
      <div className="hscroll">
        {items.map((it) => <ListingCard key={it.id} item={it} compact />)}
      </div>
    </section>
  );
}

// Two-colour "sun behind a cloud" so the marine weather button reads as weather at a glance
function WeatherIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      <g stroke="#d99a00" strokeWidth="1.8">
        <path d="M8.5 2.5v1.6M3.3 4.6l1.1 1.1M1.5 9.5h1.6M13.7 4.6l-1.1 1.1" />
      </g>
      <circle cx="8.5" cy="9.5" r="3.6" fill="#f4c95d" stroke="#d99a00" strokeWidth="1.6" />
      <path d="M9.6 20.5a3.6 3.6 0 01-.4-7.2 5 5 0 019.5 1.4 3 3 0 01-.6 5.8z" fill="#fff" stroke="currentColor" strokeWidth="1.9" />
    </svg>
  );
}

// Top of the home screen, shared by the market and the two guides (pages/HomePager.jsx): logo, language,
// marine weather (/sea), notifications and account.
export function HomeHeader() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { unread } = useNotifications();
  return (
    <>
      <header className="head">
        <div className="brand"><img src="/logo.png" alt="" />{t('app.name')}</div>
        <div className="head-actions">
          <LanguageSwitcher />
          <Link className="iconbtn weather" to="/sea" aria-label={t('sea.screen_title')} title={t('sea.screen_title')}>
            <WeatherIcon />
          </Link>
          <Link className="iconbtn" to={user ? '/notifications' : '/login?next=%2Fnotifications'} aria-label={t('notif.title')}>
            <Icon name="bell" />
            {unread > 0 && <span className="dot">{unread > 9 ? '9+' : unread}</span>}
          </Link>
          <Link className="iconbtn" to={user ? '/account' : '/login'} aria-label={user ? t('nav.account') : t('login.title')}>
            <Icon name="user" />
          </Link>
        </div>
      </header>
    </>
  );
}

// Home = Marsa open market only (boats, engines, fishing equipment). The two guides are one swipe away (HomePager).
export default function Home() {
  const { t } = useI18n();
  const [types, setTypes] = useState([]);
  const [chip, setChip] = useState('all'); // 'all' | 'engine' | 'equipment' | boat type id

  useEffect(() => {
    getBoatTypes().then(setTypes);
  }, []);

  const filters =
    chip === 'all' ? { kinds: MARKET_KINDS } : chip === 'engine' || chip === 'equipment' ? { kind: chip } : { kind: 'boat', typeId: chip };

  return (
    <>
      <Link to="/search" className="searchbox"><Icon name="search" color="#51708A" />{t('home.search_hint')}</Link>

      <NotifyPrompt />

      <NewsStrip />

      <div className="shortcuts">
        <Link to="/?g=marine" className="shortcut"><Icon name="compass" size={28} /><span>{t('guide.marine')}</span></Link>
        <Link to="/?g=fisher" className="shortcut"><Icon name="anchor" size={28} /><span>{t('guide.fisher')}</span></Link>
        <Link to="/fish" className="shortcut"><Icon name="fish" size={28} /><span>{t('fish.title')}</span></Link>
      </div>

      <SponsorsStrip />

      <SponsoredStrip />

      <div className="section-title">{t('home.market')}</div>
      <div className="chips">
        <button className={`chip ${chip === 'all' ? 'on' : ''}`} onClick={() => setChip('all')}>{t('common.all')}</button>
        {types.map((tp) => (
          <button key={tp.id} className={`chip ${chip === tp.id ? 'on' : ''}`} onClick={() => setChip(tp.id)}>{boatTypeName(tp)}</button>
        ))}
        <button className={`chip ${chip === 'engine' ? 'on' : ''}`} onClick={() => setChip('engine')}>{t('kind.engines')}</button>
        <button className={`chip ${chip === 'equipment' ? 'on' : ''}`} onClick={() => setChip('equipment')}>{t('kind.equipment_plural')}</button>
      </div>

      <ListingFeed filters={filters} emptyText={t('home.empty')} />
    </>
  );
}
