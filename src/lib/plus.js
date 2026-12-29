import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { supabase } from '../supabase';
import { clearSeaCache } from './sea';

// The Android build from Google Play may not sell a digital subscription outside Google's billing, nor point to
// another way to pay: there the app only shows whether Plus is active. Payment is on app.marsadz.app (web / installed PWA).
export const CAN_SELL = !Capacitor.isNativePlatform();

export const RECEIPTS = 'plus-receipts';

// { month, year, pack, manual, trial_hours, rip, holder } or null when nothing is for sale (or before migration 032)
export function usePlusOffer(userId) {
  const [offer, setOffer] = useState(undefined);
  useEffect(() => {
    if (!CAN_SELL) return setOffer(null);
    let live = true;
    supabase.rpc('plus_offer').then(({ data }) => {
      if (live) setOffer(data && (data.month || data.year) && data.manual ? data : null);
    });
    return () => {
      live = false;
    };
  }, [userId]);
  return offer;
}

// My subscription: { active, until, payment, pack, packPayment, loading, reload }
export function useMyPlus(userId) {
  const [s, setS] = useState({ active: false, until: null, payment: null, pack: null, packPayment: null, loading: !!userId });
  const apply = useCallback((d) => {
    setS((old) => {
      if (!!d?.active !== old.active) clearSeaCache(); // the saved forecast has the other version of the locked days
      return { active: !!d?.active, until: d?.until ? new Date(d.until) : null, payment: d?.payment || null, pack: d?.pack || null, packPayment: d?.pack_payment || null, loading: false };
    });
    return d;
  }, []);
  const reload = useCallback(async () => {
    if (!userId) return apply(null);
    const { data, error } = await supabase.rpc('my_plus');
    if (!error) return apply(data);
    // before migration 032: only the subscription row
    const old = await supabase.from('plus_subscriptions').select('expires_at').eq('user_id', userId).maybeSingle();
    const until = old.data?.expires_at;
    return apply({ active: !!until && new Date(until) > new Date(), until });
  }, [userId, apply]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ...s, reload, apply };
}
