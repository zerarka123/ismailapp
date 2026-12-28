import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { PIXEL_ON, setPixelChoice } from '../lib/pixel';

// Asked once, on the Plus page only. "No" is as easy as "yes" and changes nothing in the page.
export default function PixelConsent({ choice, onChoice }) {
  const { t } = useI18n();
  if (!PIXEL_ON || choice) return null;
  const pick = (yes) => {
    setPixelChoice(yes);
    onChoice(yes ? 'yes' : 'no');
  };
  return (
    <section className="box pixel-ask" aria-label={t('px.title')}>
      <b>{t('px.title')}</b>
      <p className="muted small">{t('px.text')} <Link to="/privacy">{t('px.more')}</Link></p>
      <div className="pixel-ask-btns">
        <button type="button" className="mini" onClick={() => pick(false)}>{t('px.no')}</button>
        <button type="button" className="mini" onClick={() => pick(true)}>{t('px.yes')}</button>
      </div>
    </section>
  );
}
