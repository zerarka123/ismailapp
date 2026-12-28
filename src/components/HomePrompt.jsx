import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { supabase } from '../supabase';
import { usePlusOffer } from '../lib/plus';
import Icon from './Icon.jsx';
import NotifyPrompt from './NotifyPrompt.jsx';

// The one card slot under the search box of the home screen: Marsa Plus first, else "turn on notifications".
// Plus is shown only where it can be bought (usePlusOffer is null in the Google Play build, which may not
// mention a price), and not to someone who has it or whose payment is being checked.
// "Not now" hides Plus for 7 days on this device; the notification card then takes the slot again.

const KEY = 'marsa.plusPrompt.until';
const LATER_MS = 7 * 24 * 60 * 60 * 1000;

function snoozed() {
  try {
    return Number(localStorage.getItem(KEY) || 0) > Date.now();
  } catch {
    return false;
  }
}

// true / false once known, undefined while loading. Not useMyPlus: that one also clears the saved forecast,
// which a subscriber needs offline.
function useWantsPlus(userId) {
  const [state, setState] = useState({ userId, wants: userId ? undefined : true });
  useEffect(() => {
    if (!userId) return setState({ userId, wants: true });
    let live = true;
    supabase.rpc('my_plus').then(({ data, error }) => {
      if (live) setState({ userId, wants: !error && !data?.active && data?.payment?.status !== 'pending' });
    });
    return () => {
      live = false;
    };
  }, [userId]);
  return state.userId === userId ? state.wants : undefined;
}

function PlusCard({ offer, onLater }) {
  const { t } = useI18n();
  const plan = offer.month ? 'month' : 'year';
  return (
    <div className="box notify-prompt plus-prompt">
      <div className="np-head">
        <span className="np-icon"><Icon name="star" /></span>
        <div>
          <b>{t('pp.title')}</b>
          <p className="muted small">{t('pp.text')}</p>
          <p className="pp-price">{t(`pp.${plan}`, { amount: `${offer[plan]} ${t('price.currency')}` })}</p>
        </div>
      </div>
      <div className="np-actions">
        <Link className="btn sm" to="/plus">{t('pp.open')}</Link>
        <button type="button" className="btn alt sm" onClick={onLater}>{t('np.later')}</button>
      </div>
    </div>
  );
}

function PlusOrNotify() {
  const { user } = useAuth();
  const offer = usePlusOffer(user?.id);
  const wants = useWantsPlus(user?.id);
  const [closed, setClosed] = useState(false);

  if (closed) return null; // do not answer "not now" with a second card
  if (offer === undefined || (offer && wants === undefined)) return null;
  if (!offer || !wants) return <NotifyPrompt />;

  function later() {
    try {
      localStorage.setItem(KEY, String(Date.now() + LATER_MS));
    } catch {
      /* storage blocked: the card simply comes back next time */
    }
    setClosed(true);
  }
  return <PlusCard offer={offer} onLater={later} />;
}

export default function HomePrompt() {
  const [hidden] = useState(snoozed);
  return hidden ? <NotifyPrompt /> : <PlusOrNotify />;
}
