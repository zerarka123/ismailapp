import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';
import { errorText } from '../errors';
import { cleanPhone, fmtDate, PHONE_RE } from '../lib/format';
import { RECEIPTS } from '../lib/plus';
import { codeLink } from '../lib/promo';
import CopyRow, { showRip } from './CopyRow.jsx';
import ImagePicker from './ImagePicker.jsx';

function PackForm({ offer, user, apply, onDone }) {
  const { t } = useI18n();
  const { profile } = useAuth();
  const [f, setF] = useState({ kind: 'group', name: '', phone: profile?.phone || '', ref: '' });
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function send(e) {
    e.preventDefault();
    setErr('');
    if (f.name.trim().length < 2 || !PHONE_RE.test(cleanPhone(f.phone))) return setErr(t('plus.err_bad_pack'));
    if (f.ref.replace(/[^0-9a-z]/gi, '').length < 4) return setErr(t('plus.err_bad_reference'));
    if (!images.length) return setErr(t('plus.err_no_receipt'));
    setBusy(true);
    const { blob } = images[0];
    const path = `${user.id}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const up = await supabase.storage.from(RECEIPTS).upload(path, blob, { contentType: blob.type });
    const res = up.error ? up : await supabase.rpc('submit_pack_payment', { p_reference: f.ref, p_receipt: path, p_name: f.name, p_kind: f.kind, p_phone: cleanPhone(f.phone) });
    setBusy(false);
    if (res.error) {
      if (!up.error) supabase.storage.from(RECEIPTS).remove([path]).then(() => {}, () => {});
      return setErr(errorText(res.error));
    }
    apply(res.data);
    onDone();
  }

  return (
    <form onSubmit={send} noValidate>
      <div className="plus-plans" style={{ gridTemplateColumns: '1fr 1fr' }}>
        {['group', 'shop'].map((k) => (
          <button key={k} type="button" className={`plus-plan ${f.kind === k ? 'on' : ''}`} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{t(`promo.${k}`)}</button>
        ))}
      </div>
      <p className="muted small">{t(`pack.rule_${f.kind}`)}</p>
      <div className="field"><label htmlFor="pack-name">{t('promo.buyer')}</label><input id="pack-name" className="input" value={f.name} onChange={set('name')} maxLength={100} /></div>
      <div className="field"><label htmlFor="pack-phone">{t('field.phone')}</label><input id="pack-phone" className="input" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={20} /></div>
      <p className="plus-step"><b>1.</b> {t('plus.step1', { amount: `${offer.pack} ${t('price.currency')}` })}</p>
      <CopyRow label="RIP" value={offer.rip} shown={showRip(offer.rip)} />
      <CopyRow label={t('plus.holder')} value={offer.holder} />
      <p className="plus-step"><b>2.</b> {t('plus.step2')}</p>
      <div className="field"><label htmlFor="pack-ref">{t('plus.reference')}</label><input id="pack-ref" className="input" dir="ltr" value={f.ref} onChange={set('ref')} maxLength={50} autoComplete="off" /></div>
      <div className="field"><label>{t('plus.receipt')}</label><ImagePicker images={images} setImages={setImages} max={1} /></div>
      {err && <p className="msg err" role="alert">{err}</p>}
      <button className="btn" disabled={busy}>{busy ? t('common.wait') : t('pack.send')}</button>
      <p className="muted small">{t('pack.note')}</p>
    </form>
  );
}

// /plus: the pack for 10 people. Paid with BaridiMob; the code shows here once the admin confirms (migration 035)
export default function PackBuy({ offer, user, plus }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { pack, packPayment: pay } = plus;
  const pending = pay?.status === 'pending';
  const share = pack && `https://wa.me/?text=${encodeURIComponent(t('promo.wa_text', { code: pack.code, n: pack.remaining, link: codeLink(pack.code) }))}`;

  return (
    <section className="box plus-pay">
      <b>{t('pack.title', { amount: `${offer.pack} ${t('price.currency')}` })}</b>
      {!pack && <p className="muted small">{t('pack.text')}</p>}
      {pack && (
        <>
          <CopyRow label={t('pack.my_code')} value={pack.code} />
          <p className="muted small">{t('pack.private')}</p>
          <div className="row-between"><span>{t('promo.used_of', { used: pack.used, seats: pack.seats })}</span><b>{t('promo.left_n', { n: pack.remaining })}</b></div>
          {pack.next_expiry && <p className="muted small">{t('promo.valid_until', { date: fmtDate(pack.next_expiry) })}</p>}
          {!pack.active && <p className="msg err">{t('promo.stopped')}</p>}
          {pack.active && pack.remaining > 0 && <a className="btn wa" href={share} target="_blank" rel="noreferrer">{t('pack.share')}</a>}
        </>
      )}
      {pending && <p className="msg info" role="status">{t('pack.pending', { ref: pay.reference })}</p>}
      {pay?.status === 'rejected' && <p className="msg err">{t('pack.rejected')}{pay.note ? ` ${pay.note}` : ''}</p>}
      {!pending && !open && (user
        ? <button type="button" className={`btn ${pack ? 'alt' : 'sand'}`} onClick={() => setOpen(true)}>{t(pack ? 'pack.again' : 'pack.buy')}</button>
        : <Link className="btn sand" to="/login?next=%2Fplus">{t('pack.buy')}</Link>)}
      {!pending && open && user && <PackForm offer={offer} user={user} apply={plus.apply} onDone={() => setOpen(false)} />}
    </section>
  );
}
