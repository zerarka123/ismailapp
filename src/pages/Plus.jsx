import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import Icon from '../components/Icon.jsx';
import ImagePicker from '../components/ImagePicker.jsx';
import NeedLogin from '../components/NeedLogin.jsx';
import { errorText } from '../errors';
import { goBack } from '../lib/goBack';
import PixelConsent from '../components/PixelConsent.jsx';
import { pixelChoice, trackPixel, usePlusPageView } from '../lib/pixel';
import { CAN_SELL, RECEIPTS, useMyPlus, usePlusOffer } from '../lib/plus';

// "مرسى بلس": what the subscription opens, and how to pay for it (migration 032).
//   BaridiMob: copy the RIP, pay in BaridiMob, send the operation number + receipt -> opens at once, the admin confirms.
// Card payment (functions plus-checkout / plus-webhook) is written but not offered: BaridiMob only for now.
const FEATURES = ['f1', 'f2', 'f3', 'f4'];
const showRip = (rip) => rip.replace(/(\d{8})(\d{10})(\d{2})/, '$1 $2 $3');

function CopyRow({ label, value, shown = value, onCopy }) {
  const { t } = useI18n();
  const [ok, setOk] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setOk(true);
      onCopy?.();
      setTimeout(() => setOk(false), 2000);
    } catch {
      /* clipboard blocked: the number can still be selected by hand */
    }
  }
  return (
    <div className="plus-copy">
      <span className="grow"><span className="muted small">{label}</span><br /><b dir="ltr">{shown}</b></span>
      <button type="button" className="mini" onClick={copy}>{ok ? t('plus.copied') : t('plus.copy')}</button>
    </div>
  );
}

function Pay({ offer, user, apply }) {
  const { t } = useI18n();
  const plans = ['month', 'year'].filter((p) => offer[p]);
  const [plan, setPlan] = useState(plans[0]);
  const [ref, setRef] = useState('');
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function send(e) {
    e.preventDefault();
    setErr('');
    if (ref.replace(/[^0-9a-z]/gi, '').length < 4) return setErr(t('plus.err_bad_reference'));
    if (!images.length) return setErr(t('plus.err_no_receipt'));
    setBusy(true);
    const { blob } = images[0];
    const path = `${user.id}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const up = await supabase.storage.from(RECEIPTS).upload(path, blob, { contentType: blob.type });
    const res = up.error ? up : await supabase.rpc('submit_plus_payment', { p_plan: plan, p_reference: ref, p_receipt: path });
    if (res.error) {
      if (!up.error) supabase.storage.from(RECEIPTS).remove([path]).then(() => {}, () => {});
      setBusy(false);
      return setErr(errorText(res.error));
    }
    // The receipt is in: the admin still has to confirm it, so this counts requests, not money received
    trackPixel('Subscribe', { content_name: 'marsa_plus', content_category: plan, value: offer[plan], currency: 'DZD' });
    apply(res.data);
    window.scrollTo(0, 0);
  }

  return (
    <section className="box plus-pay">
      <b>{t('plus.choose')}</b>
      <div className="plus-plans" style={{ gridTemplateColumns: `repeat(${plans.length}, 1fr)` }}>
        {plans.map((p) => (
          <button key={p} type="button" className={`plus-plan ${plan === p ? 'on' : ''}`} aria-pressed={plan === p} onClick={() => setPlan(p)}>
            <span>{t(`plus.${p}`)}</span>
            <b>{offer[p]} {t('price.currency')}</b>
          </button>
        ))}
      </div>

      <form onSubmit={send} noValidate>
        <p className="plus-step"><b>1.</b> {t('plus.step1', { amount: `${offer[plan]} ${t('price.currency')}` })}</p>
        <CopyRow label="RIP" value={offer.rip} shown={showRip(offer.rip)} onCopy={() => trackPixel('InitiateCheckout', { content_name: 'marsa_plus', content_category: plan, value: offer[plan], currency: 'DZD' })} />
        <CopyRow label={t('plus.holder')} value={offer.holder} />
        <p className="plus-step"><b>2.</b> {t('plus.step2')}</p>
        <div className="field">
          <label htmlFor="plus-ref">{t('plus.reference')}</label>
          <input id="plus-ref" className="input" dir="ltr" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={50} autoComplete="off" />
        </div>
        <div className="field">
          <label>{t('plus.receipt')}</label>
          <ImagePicker images={images} setImages={setImages} max={1} />
        </div>
        {err && <p className="msg err" role="alert">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? t('common.wait') : t('plus.send')}</button>
        <p className="muted small">{offer.trial_hours > 0 ? t('plus.send_note') : t('plus.send_note_wait')}</p>
      </form>
    </section>
  );
}

export default function Plus() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const plus = useMyPlus(user?.id);
  const offer = usePlusOffer(user?.id);
  const [choice, setChoice] = useState(pixelChoice);
  usePlusPageView(choice);
  const pay = plus.payment;
  const pending = pay?.status === 'pending';

  const date = (d) => new Date(d).toLocaleDateString(locale);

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

      {plus.until && <p className="msg ok" role="status">{t('plus.active_until', { date: date(plus.until) })}</p>}
      {pending && plus.active && !plus.until && <p className="msg ok" role="status">{t('plus.open_now')}</p>}
      {pending && <p className="msg info">{t('plus.pending', { ref: pay.reference })}</p>}
      {pay?.status === 'rejected' && <p className="msg err">{t('plus.rejected')}{pay.note ? ` ${pay.note}` : ''}</p>}
      {plus.active && <button className="btn" onClick={() => nav('/sea')}>{t('plus.go_sea')}</button>}

      {offer === null && !plus.active && !plus.loading && <p className="msg info">{t(CAN_SELL ? 'plus.soon_note' : 'plus.native_note')}</p>}
      {offer && !user && <NeedLogin text={t('plus.login')} />}
      {offer && user && !plus.loading && !pending && (
        <Pay key={plus.until?.getTime() || 0} offer={offer} user={user} apply={plus.apply} />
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

      <PixelConsent choice={choice} onChoice={setChoice} />

      <p className="muted small center">{t('sea.safety')}</p>
    </div>
  );
}
