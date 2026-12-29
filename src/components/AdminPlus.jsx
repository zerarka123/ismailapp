import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { useI18n } from '../i18n/index.jsx';
import AdminPromo from './AdminPromo.jsx';
import { errorText } from '../errors';
import { fmtDate, isMissingSchema } from '../lib/format';
import { RECEIPTS } from '../lib/plus';
import { isNative, registerWebPush, webPushSupported } from '../lib/push';

const TONE = { pending: 'warn', confirmed: 'ok', rejected: 'bad', failed: 'bad' };
const numOrNull = (v) => (String(v).trim() === '' ? null : Number(v));
const priceOk = (v) => v === null || (Number.isInteger(v) && v >= 50 && v <= 1000000);

function Settings({ s, onSaved }) {
  const { t } = useI18n();
  const [f, setF] = useState({
    month: s.price_month ?? '', year: s.price_year ?? '', rip: s.rip ?? '', holder: s.holder ?? '',
    manual: s.manual_on, trial: s.trial_hours,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    const month = numOrNull(f.month);
    const year = numOrNull(f.year);
    const trial = Number(f.trial);
    const rip = f.rip.replace(/\D/g, '');
    if (!priceOk(month) || !priceOk(year)) return setErr(t('apl.v_price'));
    if (rip ? rip.length !== 20 : f.manual) return setErr(t('apl.v_rip'));
    if (f.manual && !f.holder.trim()) return setErr(t('apl.v_rip'));
    if (String(f.trial).trim() === '' || !Number.isInteger(trial) || trial < 0 || trial > 168) return setErr(t('apl.v_trial'));
    setErr('');
    setBusy(true);
    const { error } = await supabase.rpc('admin_save_plus_settings', {
      p_month: month, p_year: year, p_rip: rip, p_holder: f.holder, p_manual: f.manual, p_card: false, p_trial_hours: trial,
    });
    setBusy(false);
    if (error) return setErr(errorText(error));
    onSaved();
  }

  return (
    <form className="edit-form" onSubmit={save} noValidate>
      <div className="row2">
        <div className="field"><label>{t('apl.price_month')}</label><input className="input" dir="ltr" inputMode="numeric" value={f.month} onChange={set('month')} /></div>
        <div className="field"><label>{t('apl.price_year')}</label><input className="input" dir="ltr" inputMode="numeric" value={f.year} onChange={set('year')} /></div>
      </div>
      <div className="field"><label>{t('apl.rip')}</label><input className="input" dir="ltr" inputMode="numeric" value={f.rip} onChange={set('rip')} maxLength={30} autoComplete="off" /></div>
      <div className="field"><label>{t('apl.holder')}</label><input className="input" value={f.holder} onChange={set('holder')} maxLength={80} /></div>
      <div className="field"><label>{t('apl.trial')}</label><input className="input" dir="ltr" inputMode="numeric" value={f.trial} onChange={set('trial')} /></div>
      <p><label><input type="checkbox" checked={f.manual} onChange={set('manual')} /> {t('apl.manual_on')}</label></p>
      {err && <p className="msg err" role="alert">{err}</p>}
      <button className="btn sm" disabled={busy}>{busy ? t('common.wait') : t('common.save')}</button>
    </form>
  );
}

// "Will this phone ring when somebody pays?" Shows the answer, turns it on, and sends a real test (migration 033).
function PushCheck() {
  const { t } = useI18n();
  const [state, setState] = useState(null); // 'on' | 'off' | 'denied' | 'install' | 'native'
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    if (await isNative()) return setState('native');
    if (!webPushSupported()) return setState('install');
    if (Notification.permission === 'denied') return setState('denied');
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    setState(Notification.permission === 'granted' && sub ? 'on' : 'off');
  }, []);
  useEffect(() => {
    check().catch(() => setState('off'));
  }, [check]);

  async function enable() {
    setBusy(true);
    await registerWebPush(true).catch(() => false);
    await check().catch(() => {});
    setBusy(false);
  }
  async function test() {
    setBusy(true);
    setMsg(null);
    if (state === 'on') await registerWebPush().catch(() => false); // make sure the server knows this device
    const { data, error } = await supabase.rpc('admin_test_push');
    setBusy(false);
    if (error) return setMsg({ type: 'err', text: isMissingSchema(error) ? t('apl.push_migration') : errorText(error) });
    setMsg(data > 0 ? { type: 'ok', text: t('apl.push_sent', { n: data }) } : { type: 'err', text: t('apl.push_none') });
  }

  if (!state) return null;
  return (
    <div className="box">
      <b>{t('apl.push_title')}</b>
      {state !== 'native' && <p className={`msg ${state === 'on' ? 'ok' : 'err'}`}>{t(`apl.push_${state}`)}</p>}
      <div className="mine-actions">
        {state === 'off' && <button className="mini primary" disabled={busy} onClick={enable}>{t('apl.push_enable')}</button>}
        <button className="mini" disabled={busy} onClick={test}>{busy ? t('common.wait') : t('apl.push_test')}</button>
      </div>
      {msg && <p className={`msg ${msg.type}`} role="status">{msg.text}</p>}
    </div>
  );
}

// Admin -> Marsa Plus: who paid, BaridiMob payments to confirm, prices and payment methods (migration 032)
export default function AdminPlus() {
  const { t } = useI18n();
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [receipt, setReceipt] = useState({}); // payment id -> signed address (valid 5 minutes)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_plus_payments');
    if (error) return setMsg({ type: 'err', text: isMissingSchema(error) ? t('apl.needs_migration') : errorText(error) });
    setD(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function show(p) {
    if (receipt[p.id]) return setReceipt({ ...receipt, [p.id]: null });
    const { data, error } = await supabase.storage.from(RECEIPTS).createSignedUrl(p.receipt_path, 300);
    if (error) return setMsg({ type: 'err', text: errorText(error) });
    setReceipt({ ...receipt, [p.id]: data.signedUrl });
  }
  async function review(p, ok) {
    let note = null;
    if (!ok) {
      note = window.prompt(t('apl.no_ask'), '');
      if (note === null) return;
    }
    setBusyId(p.id);
    const { error } = await supabase.rpc('admin_review_plus_payment', { p_id: p.id, p_ok: ok, p_note: note });
    setBusyId(null);
    setMsg(error ? { type: 'err', text: errorText(error) } : { type: 'ok', text: t('apl.done') });
    load();
  }

  return (
    <>
      {msg && <p className={`msg ${msg.type}`}>{msg.text}</p>}
      {!d && !msg && <p className="muted center">{t('common.loading')}</p>}
      {d && (
        <>
          <div className="row2">
            <div className="box"><span className="muted small">{t('apl.active')}</span><br /><b>{d.active}</b></div>
            <div className="box"><span className="muted small">{t('apl.month_total')}</span><br /><b>{d.month_total} {t('price.currency')}</b></div>
          </div>
          <PushCheck />
          <div className="box">
            <button className="linkbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{t('apl.settings')}</button>
            {open && <Settings s={d.settings} onSaved={() => { setOpen(false); setMsg({ type: 'ok', text: t('admin.saved') }); load(); }} />}
          </div>
          <AdminPromo />
          {d.rows.length === 0 && <p className="empty">{t('apl.none')}</p>}
          {d.rows.map((p) => (
            <div key={p.id} className="box">
              <div className="admin-head">
                <b style={{ flex: 1, minWidth: 0 }}>{p.name || p.email || t('admin.deleted_item')}</b>
                <span className={`pill ${TONE[p.status]}`}>{t(`apl.${p.status}`)}</span>
              </div>
              <div><b>{p.amount} {t('price.currency')}</b> · {t(`plus.${p.plan}`)} · {p.method === 'chargily' ? 'Edahabia / CIB' : 'BaridiMob'}</div>
              <div className="muted small">{fmtDate(p.created_at)}{p.phone && <> · <span dir="ltr">{p.phone}</span></>}{p.name && p.email && <> · <span dir="ltr">{p.email}</span></>}</div>
              {p.reference && <div className="small">{t('plus.reference')}: <b dir="ltr">{p.reference}</b></div>}
              {p.status === 'confirmed' && p.expires_at && <div className="muted small">{t('admin.ends', { date: fmtDate(p.expires_at) })}</div>}
              {p.note && <div className="muted small">{p.note}</div>}
              <div className="mine-actions">
                {p.receipt_path && <button className="mini" aria-expanded={!!receipt[p.id]} onClick={() => show(p)}>{t('apl.receipt')}</button>}
                {p.status === 'pending' && <button className="mini primary" disabled={busyId === p.id} onClick={() => review(p, true)}>{t('apl.ok')}</button>}
                {p.status === 'pending' && <button className="mini danger" disabled={busyId === p.id} onClick={() => review(p, false)}>{t('apl.no')}</button>}
              </div>
              {receipt[p.id] && <img className="plus-receipt" src={receipt[p.id]} alt={t('apl.receipt')} />}
            </div>
          ))}
        </>
      )}
    </>
  );
}
