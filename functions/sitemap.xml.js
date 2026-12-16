import { esc, isAppOnlyCat, rest, siteOf, supabaseConfig } from './_lib/seo.js';

// /sitemap.xml — latest published listings (up to 1000) with lastmod, and active professional pages (up to 1000)
export async function onRequestGet({ env }) {
  const site = siteOf(env);
  const cfg = supabaseConfig(env);
  const rows = cfg ? await rest(cfg, 'listings?status=eq.published&select=id,bumped_at,published_at&order=bumped_at.desc.nullslast&limit=1000', 6000) : null;
  const urls = [`<url><loc>${esc(site)}/</loc></url>`];
  for (const r of Array.isArray(rows) ? rows : []) {
    const d = new Date(r.bumped_at || r.published_at);
    const last = Number.isNaN(d.getTime()) ? '' : `<lastmod>${d.toISOString()}</lastmod>`;
    urls.push(`<url><loc>${esc(site)}/listing/${esc(r.id)}</loc>${last}</url>`);
  }
  const [pros, onSite] = cfg
    ? await Promise.all([
        rest(cfg, 'professional_profiles?status=eq.active&select=id,subscription_ends_at&order=id&limit=1000', 6000),
        rest(cfg, 'site_pros?select=id,category_slug&limit=5000', 6000),
      ])
    : [null, null];
  // activities with a page on marsadz.app are listed in that site's sitemap (their canonical), not here
  const siteIds = new Set((Array.isArray(onSite) ? onSite : []).filter((r) => !isAppOnlyCat(r.category_slug)).map((r) => r.id));
  for (const p of Array.isArray(pros) ? pros : []) {
    if (siteIds.has(p.id)) continue;
    if (!p.subscription_ends_at || new Date(p.subscription_ends_at) > new Date()) urls.push(`<url><loc>${esc(site)}/pro/${esc(p.id)}</loc></url>`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=3600' } });
}
