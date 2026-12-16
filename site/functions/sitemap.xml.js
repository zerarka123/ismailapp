import { SITE, cached, esc, isAppOnlyCat, rest, supabaseConfig, wilayaSlug } from './_lib/site.js';
import { KINDS } from './annonces/[[path]].js';
import { PORTS } from './meteo-marine/[[path]].js';

// /sitemap.xml — home, categories and active activities. Stopped activities drop out within minutes.
export async function onRequestGet(context) {
  const cfg = supabaseConfig(context.env);
  return cached(context, '/__sitemap', async () => {
    const [cats, pros, lst] = cfg
      ? await Promise.all([
          rest(cfg, 'site_categories?select=slug&limit=100'),
          rest(cfg, 'site_pros?select=id,created_at,category_slug&order=created_at.desc&limit=5000', 6000),
          rest(cfg, 'listings?status=eq.published&select=kind,product_type,wilayas(name_ar)&limit=5000', 6000),
        ])
      : [null, null, null];
    const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    const url = (loc, lastmod) => `<url><loc>${esc(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
    const items = [url(`${SITE}/`)];
    // branches shown in the app only (fishermen) are not listed
    for (const c of Array.isArray(cats) ? cats : []) if (!isAppOnlyCat(c.slug)) items.push(url(`${SITE}/c/${c.slug}`));
    // listing pages: /annonces, one per kind, and one per kind + wilaya that has at least one live listing
    // sea forecast pages (change every few hours)
    items.push(url(`${SITE}/meteo-marine`, day(Date.now())));
    for (const p of PORTS) items.push(url(`${SITE}/meteo-marine/${p.slug}`, day(Date.now())));
    items.push(url(`${SITE}/annonces`));
    for (const [slug, k] of Object.entries(KINDS)) {
      items.push(url(`${SITE}/annonces/${slug}`));
      const ws = new Set();
      for (const l of Array.isArray(lst) ? lst : []) {
        if (l.kind !== k.kind || (k.kind === 'equipment' && l.product_type === 'fish')) continue;
        const w = wilayaSlug(l.wilayas?.name_ar);
        if (w) ws.add(w);
      }
      for (const w of ws) items.push(url(`${SITE}/annonces/${slug}/${w}`));
    }
    for (const p of Array.isArray(pros) ? pros : []) if (!isAppOnlyCat(p.category_slug)) items.push(url(`${SITE}/a/${p.id}`, day(p.created_at)));
    return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items.join('')}</urlset>`, {
      status: 200,
      headers: { 'content-type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300' },
    });
  });
}
