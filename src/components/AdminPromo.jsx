import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { useI18n } from '../i18n/index.jsx';
import { errorText } from '../errors';
import { fmtDate, isMissingSchema, waLink } from '../lib/format';
import { codeLink } from '../lib/promo';

// The one pack on sale: 10 people, 30 days each. Same price for shops and groups.
const PACK = { p_seats: 10, p_price_da: 1500 };
const EMPTY = { name: '', kind: 'shop', phone: '', wilaya: '' };

function Buyer({ b, busy, run }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const cur = t('price.currency');

  async function copy() {
    try {
      await navigator.clipboard.writeText(b.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the code can still be selected by hand */
    }
  }
  const state = !b.active ? ['bad', 'promo.stopped'] : b.remaining === 0 ? ['warn', 'promo.full'] : ['ok', 'promo.running'];

  return (
    <div className="box">
      <div className="admin-head">
        <b style={{ flex: 1, minWidth: 0 }}>{b.name}</b>
        <span className={`pill ${state[0]}`}>{t(state[1])}</span>
      </div>
      <div className="muted small">{t(`promo.${b.kind}`)}{b.wilaya && ` · ${b.wilaya}`}{b.phone && <> · <span dir="ltr">{b.phone}</span></>}</div>
      {b.code ? (
        <div className="plus-copy" style={{ margin: '10px 0' }}>
          <b className="grow" dir="ltr">{b.code}</b>
          <button type="button" className="mini" onClick={copy}>{copied ? t('plus.copied') : t('plus.copy')}</button>
        </div>
      ) : (
        <p className="muted small">{t('promo.private')}</p>
      )}
      <div className="row-between">
        <span>{t('promo.used_of', { used: b.used, seats: b.seats })}</span>
        <b>{t('promo.left_n', { n: b.remaining })}</b>
      </div>
      <div style={{ height: 8, borderRadius: 99, background: 'var(--line)', overflow: 'hidden', margin: '8px 0' }}>
        <div style={{ height: '100%', width: `${b.seats ? (b.used / b.seats) * 100 : 0}%`, background: 'var(--ok)' }} />
      </div>
      <div className="muted small">
        {t('promo.paid', { amount: `${b.revenue_da} ${cur}` })}
        {b.next_expiry && ` · ${t('promo.valid_until', { date: fmtDate(b.next_expiry) })}`}
        {b.expired > 0 && ` · ${t('promo.expired', { n: b.expired })}`}
      </div>
      <div className="mine-actions">
        <button type="button" className="mini primary" disabled={busy}
          onClick={() => window.confirm(t('promo.ask_pack', { name: b.name, seats: PACK.p_seats, amount: `${PACK.p_price_da} ${cur}` })) && run('admin_promo_add_pack', { p_buyer: b.id, ...PACK })}>
          {t('promo.add_pack')}
        </button>
        {b.code && b.phone && b.active && b.remaining > 0 && (
          <a className="mini" target="_blank" rel="noreferrer" href={waLink(b.phone, t('promo.wa_text', { code: b.code, n: b.remaining, link: codeLink(b.code) }))}>{t('promo.wa')}</a>
        )}
        <button type="button" className="mini" disabled={busy} onClick={() => window.confirm(t('promo.ask_code')) && run('admin_promo_new_code', { p_buyer: b.id })}>{t('promo.new_code')}</button>
        <button type="button" className={`mini ${b.active ? 'danger' : ''}`} disabled={busy} onClick={() => run('admin_promo_set_active', { p_buyer: b.id, p_active: !b.active })}>
          {t(b.active ? 'promo.stop' : 'promo.resume')}
        </button>
      </div>
    </div>
  );
}

// Admin -> Marsa Plus: promo codes sold to shops and groups, how many people joined and how many seats are left (migration 035)
export default function AdminPromo() {
  const { t } = useI18n();
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_promo_list');
    if (error) return setMsg({ type: 'err', text: isMissingSchema(error) ? t('promo.needs_migration') : errorText(error) });
    setList(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn, args) {
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) {
      setMsg({ type: 'err', text: errorText(error) });
      return false;
    }
    setMsg({ type: 'ok', text: typeof data === 'string' ? t('promo.code_is', { code: data }) : t('apl.done') });
    await load();
    return true;
  }
  async function add(e) {
    e.preventDefault();
    if (f.name.trim().length < 2) return setMsg({ type: 'err', text: t('promo.v_name') });
    if (await run('admin_promo_add', { p_name: f.name, p_kind: f.kind, p_phone: f.phone, p_wilaya: f.wilaya, ...PACK })) {
      setF(EMPTY);
      setOpen(false);
    }
  }
  const sum = (k) => list.reduce((n, b) => n + b[k], 0);

  return (
    <>
      <h2 className="section-title">{t('promo.name')}</h2>
      {msg && <p className={`msg ${msg.type}`} role="status">{msg.text}</p>}
      {!list && !msg && <p className="muted center">{t('common.loading')}</p>}
      {list && (
        <>
          <div className="row2">
            <div className="box"><span className="muted small">{t('promo.joined')}</span><br /><b>{sum('used')}</b></div>
            <div className="box"><span className="muted small">{t('promo.left')}</span><br /><b>{sum('remaining')}</b></div>
          </div>
          <div className="box">
            <button type="button" className="linkbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{t('promo.add')}</button>
            {open && (
              <form className="edit-form" onSubmit={add} noValidate>
                <div className="plus-plans" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 14 }}>
                  {['shop', 'group'].map((k) => (
                    <button key={k} type="button" className={`plus-plan ${f.kind === k ? 'on' : ''}`} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{t(`promo.${k}`)}</button>
                  ))}
                </div>
                <div className="field"><label htmlFor="promo-name">{t('promo.buyer')}</label><input id="promo-name" className="input" value={f.name} onChange={set('name')} maxLength={100} /></div>
                <div className="row2">
                  <div className="field"><label htmlFor="promo-phone">{t('field.phone')}</label><input id="promo-phone" className="input" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={20} /></div>
                  <div className="field"><label htmlFor="promo-wilaya">{t('field.wilaya')}</label><input id="promo-wilaya" className="input" value={f.wilaya} onChange={set('wilaya')} maxLength={60} /></div>
                </div>
                <p className="muted small">{t('promo.pack', { seats: PACK.p_seats, amount: `${PACK.p_price_da} ${t('price.currency')}` })}</p>
                <button className="btn sm" disabled={busy}>{busy ? t('common.wait') : t('promo.create')}</button>
              </form>
            )}
          </div>
          {list.length === 0 && <p className="empty">{t('promo.none')}</p>}
          {list.map((b) => <Buyer key={b.id} b={b} busy={busy} run={run} />)}
        </>
      )}
      <h2 className="section-title">{t('promo.payments')}</h2>
    </>
  );
}
