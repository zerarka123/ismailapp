import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';

export const showRip = (rip) => rip.replace(/(\d{8})(\d{10})(\d{2})/, '$1 $2 $3');

// A label, a value and a copy button (RIP, account name, promo code)
export default function CopyRow({ label, value, shown = value, onCopy }) {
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
