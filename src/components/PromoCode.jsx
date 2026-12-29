import { useState } from 'react';
import { supabase } from '../supabase';
import { useI18n } from '../i18n/index.jsx';
import { errorText } from '../errors';
import { isMissingSchema } from '../lib/format';
import { deviceId, forgetPromo, savedPromo } from '../lib/promo';

const KNOWN = ['too_many', 'invalid_code', 'already_subscribed', 'already_used', 'no_seats'];

// /plus: "I have a promo code" for a signed-in user without Plus (migration 035)
export default function PromoCode({ apply }) {
  const { t } = useI18n();
  const [code, setCode] = useState(savedPromo);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(e) {
    e.preventDefault();
    if (!code.trim()) return setErr(t('promo.err_invalid_code'));
    setErr('');
    setBusy(true);
    const { data, error } = await supabase.rpc('redeem_promo', { p_code: code, p_device_id: deviceId() });
    setBusy(false);
    if (error) return setErr(isMissingSchema(error) ? t('plus.err_closed') : errorText(error));
    if (data.status !== 'ok') return setErr(t(KNOWN.includes(data.status) ? `promo.err_${data.status}` : 'err.unexpected'));
    forgetPromo();
    apply(data.plus);
    window.scrollTo(0, 0);
  }

  return (
    <section className="box plus-pay">
      <form onSubmit={send} noValidate>
        <div className="field">
          <label htmlFor="promo-code">{t('promo.have')}</label>
          <input id="promo-code" className="input" dir="ltr" placeholder="MARSA-XXXXXXXX" value={code} onChange={(e) => setCode(e.target.value)} maxLength={30} autoComplete="off" autoCapitalize="characters" />
        </div>
        {err && <p className="msg err" role="alert">{err}</p>}
        <button className="btn alt" disabled={busy}>{busy ? t('common.wait') : t('promo.activate')}</button>
      </form>
    </section>
  );
}
