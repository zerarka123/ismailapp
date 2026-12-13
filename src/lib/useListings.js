import { useCallback, useEffect, useRef, useState } from 'react';
import { SUPABASE_HOST, supabase } from '../supabase';
import { PAGE_SIZE } from '../config';
import { isMissingSchema } from './format';
import { expandQuery, fuzzyMatch, orFilter } from './smartSearch';

// Columns the text search looks into, and how many recent ads the typo-tolerant fallback scans
const SEARCH_COLUMNS = ['title', 'description', 'engine_info'];
const FUZZY_SCAN = 200;
const FUZZY_SELECT = 'id, title, engine_info';

const BASE =
  'id, title, price_dzd, length_m, year_built, condition, engine_info, kind, profession, published_at, bumped_at, expires_at, status, seller_id, seller_name, wilayas(*), boat_types!left(*), listing_images(storage_path, sort_order)';
// gear_type / sponsored_until come with migration 003, price_currency with 017; the BASE select keeps older databases working
export const LISTING_SELECT = `${BASE}, gear_type, sponsored_until, price_currency`;
export const LISTING_SELECT_BASE = BASE;
// unit / quantity / offer_days / product_type come with migration 006
export const LISTING_SELECT_EXTRA = `${LISTING_SELECT}, unit, quantity, offer_days, product_type`;

// Runs build(select) and, if the database has not been migrated yet, retries with the older column list.
export async function selectListings(build) {
  const res = await build(LISTING_SELECT);
  if (res.error && isMissingSchema(res.error)) return build(LISTING_SELECT_BASE);
  return res;
}

// First page of each list (no text search) kept on the device: shown at once when the screen opens again,
// then replaced by the fresh page from the server. At most FEED_CACHE_MAX lists are kept.
const FEED_PREFIX = 'marsa.feed.';
const FEED_INDEX = 'marsa.feed.index';
const FEED_CACHE_MAX = 12;
const cacheable = (f) => !f.q && !f.ids;
function readFeed(key) {
  try {
    if (!cacheable(JSON.parse(key))) return null;
    const v = JSON.parse(localStorage.getItem(FEED_PREFIX + key) || 'null');
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
function saveFeed(key, items) {
  try {
    if (!cacheable(JSON.parse(key))) return;
    const index = (JSON.parse(localStorage.getItem(FEED_INDEX) || '[]') || []).filter((k) => k !== key);
    index.unshift(key);
    for (const old of index.splice(FEED_CACHE_MAX)) localStorage.removeItem(FEED_PREFIX + old);
    localStorage.setItem(FEED_PREFIX + key, JSON.stringify(items));
    localStorage.setItem(FEED_INDEX, JSON.stringify(index));
  } catch {
    /* storage blocked or full: no cache, nothing breaks */
  }
}

// Paged list of visible listings.
// filters: { q, typeId, kind, kinds, wilayaId, minPrice, maxPrice, ids, sellerId, sellerIds, excludeKind, sponsored }
export function useListings(filters) {
  const key = JSON.stringify(filters);
  const [items, setItems] = useState(() => readFeed(key) || []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [done, setDone] = useState(false);
  const page = useRef(0);

  const load = useCallback(
    async (reset) => {
      if (reset) {
        page.current = 0;
        const saved = readFeed(key);
        if (saved) setItems(saved);
      }
      setLoading(true);
      setError(false);
      const f = JSON.parse(key);
      if ((f.ids && f.ids.length === 0) || (f.sellerIds && f.sellerIds.length === 0)) {
        setItems([]);
        setDone(true);
        setLoading(false);
        return;
      }
      const from = page.current * PAGE_SIZE;
      // text = true: smart text filter in the database; text = false: the latest ads, matched in the browser (typos)
      const build = (select, text = true) => {
        let q = supabase
          .from('listings')
          .select(select)
          .eq('status', 'published')
          .gt('expires_at', new Date().toISOString())
          .order('bumped_at', { ascending: false })
          .range(text ? from : 0, text ? from + PAGE_SIZE - 1 : FUZZY_SCAN - 1);
        // a card shows one photo: download only the cover, the listing page still loads all of them
        if (select.includes('listing_images(')) q = q.order('sort_order', { referencedTable: 'listing_images' }).limit(1, { referencedTable: 'listing_images' });

        // One "or" per typed word: the word in any spelling (Arabic / French / English), in any searched column.
        // Several "or" filters are combined with AND, so every word must be found.
        if (f.q && text) for (const vs of expandQuery(f.q)) q = q.or(orFilter(vs, SEARCH_COLUMNS));
        if (f.kind) q = q.eq('kind', f.kind);
        if (f.kinds) q = q.in('kind', f.kinds);
        if (f.excludeKind) q = q.neq('kind', f.excludeKind);
        if (f.typeId) q = q.eq('boat_type_id', f.typeId);
        if (f.wilayaId) q = q.eq('wilaya_id', f.wilayaId);
        if (f.minPrice) q = q.gte('price_dzd', f.minPrice);
        if (f.maxPrice) q = q.lte('price_dzd', f.maxPrice);
        if (f.ids) q = q.in('id', f.ids);
        // fish ads live in the Fisherman branch, not in the general market feed
        if (!f.sellerId && !f.sellerIds && !f.ids && !f.showFish && (f.kind === 'equipment' || (f.kinds || []).includes('equipment'))) q = q.or('product_type.is.null,product_type.neq.fish');
        if (f.sellerId) q = q.eq('seller_id', f.sellerId);
        if (f.sellerIds) q = q.in('seller_id', f.sellerIds);
        if (f.sponsored) q = q.gt('sponsored_until', new Date().toISOString());
        return q;
      };

      let res;
      if (f.extra) {
        res = await build(LISTING_SELECT_EXTRA);
        if (res.error && isMissingSchema(res.error)) res = await selectListings(build);
      } else {
        res = f.sponsored ? await build(LISTING_SELECT) : await selectListings(build);
      }
      let { data, error: err } = res;
      // Nothing found with the exact spellings: look for close ones (a typo, or a name the dictionary does not know)
      let fuzzy = false;
      if (!err && f.q && reset && data.length === 0) {
        // scan only the few text columns of the latest ads, then load the full cards of the matches (at most one page)
        const wide = await build(FUZZY_SELECT, false);
        if (!wide.error) {
          const hits = wide.data.filter((it) => fuzzyMatch(f.q, it.title, it.engine_info)).slice(0, PAGE_SIZE).map((it) => it.id);
          if (hits.length) {
            const full = await selectListings((select) => build(select, false).in('id', hits));
            if (!full.error) data = full.data;
          }
          fuzzy = true;
        }
      }
      if (err) {
        // Sponsored strip on a database without migration 003: just show nothing
        if (f.sponsored && isMissingSchema(err)) {
          setItems([]);
          setDone(true);
          setLoading(false);
          return;
        }
        console.error('Supabase fetch error:', err);
        setError(`${err.code || ''} ${err.message || ''} @ ${SUPABASE_HOST}`.trim());
        setLoading(false);
        return;
      }
      setItems((prev) => (reset ? data : [...prev, ...data]));
      if (reset && !fuzzy) saveFeed(key, data);
      setDone(fuzzy || data.length < PAGE_SIZE);
      page.current += 1;
      setLoading(false);
    },
    [key]
  );

  useEffect(() => {
    load(true);
  }, [load]);

  return { items, loading, error, done, more: () => load(false), reload: () => load(true) };
}
